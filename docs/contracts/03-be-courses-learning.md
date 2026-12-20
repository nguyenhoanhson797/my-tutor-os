# BE courses and learning contracts (mytutoros-api, Plan 2 / Slice 1)

Authoritative REST, permission, concurrency, view-shape, and outbox contract for the
Slice-1 courses and learning endpoints in `mytutoros-api` (BE), consumed by `mytutoros-web` (FE)
and `mytutoros-agent` (Agent). References [Contract 01](01-be-foundation.md) and
[Contract 02](02-agent-api.md). All endpoints live under `/api/v1` unless noted.

---

## 1. Scope & Bearer / Workspace Rules

- **Prefix & Auth Transport:** Every route in this contract is under `/api/v1` and requires
  `Authorization: Bearer <user_jwt>` (RS256 user token, `aud` contains `"mytutoros-api"`,
  verified against DB + Redis on every request per Contract 01 sections 1.1 & 1.4).
  No `X-Tenant-ID` header, no cookies, no anonymous sessions, and no CSRF.
- **Workspace Claim:** `Actor.workspace_id` comes strictly from the JWT `wid` claim and the
  caller's active workspace membership (`memberships`). Domain payloads use `workspace_id`
  (never the legacy monolith `tenant_id`).
- **Same-Workspace Isolation:** Slice 1 enforces strict same-workspace isolation. Any course,
  release, or enrollment outside `actor.workspace_id` returns `404 not_found`, never `403 forbidden`.
- **Private Learner Ownership:** Enrollment, progress, attempts, private notes, and upgrades
  require both `enrollment.workspace_id == actor.workspace_id` AND
  `enrollment.learner_id == actor.user_id`. Failure returns `404 not_found`. Workspace `owner`
  and `admin` roles never bypass private learner ownership.
- **Assets Deferred:** Asset upload, approval, and delivery are deferred out of Slice 1.
  - Any non-null `cover_asset_id`, block `asset_id`, or `captions_asset_id` on course create,
    patch, or draft ops is rejected atomically with `422 validation_error`
    (`detail: "Asset delivery is not configured in this slice"`).
  - Drafts may still store `image` and `file_embed` blocks with `asset_id: null`, and
    `POST /api/v1/courses/{course_id}/validate` emits an `asset_required` issue so they
    cannot publish until the assets slice lands.
  - `GET /api/v1/enrollments/{enrollment_id}/lessons/{lesson_id}` always returns
    `"asset_refs": []` in Slice 1.
- **Service Purity:** Grading helpers (`get_grading_block`, `grade_response`) live only in
  `app/services/` with zero FastAPI imports so future MCP tools reuse them directly. **No
  grading HTTP route exists.**

---

## 2. Error Codes & Permission Amendments to Contract 01

All error responses use `application/problem+json` with `X-Request-ID` echoed in `request_id`
(Contract 01 section 3.1). Clients branch on `code`, never on `detail` or `title`.

### 2.1 Added / Amended Error Codes

| `code` | HTTP | Extra members | Trigger |
|---|---|---|---|
| `op_invalid` | 422 | `details: {"index": int, "reason": str}` | `POST /api/v1/courses/{course_id}/ops` when a draft operation fails (`reason` in `not_found \| duplicate_id \| invalid_block \| invalid_index \| invalid_payload`), leaving DB `revision` and `content` unchanged |
| `revision_conflict` | 412 | `details: {"revision": int}` | `If-Match` revision differs from the persisted draft `revision` |
| `idempotency_conflict` | 409 | — | Reusing an `Idempotency-Key` with a different canonical request payload digest |
| `validation_error` | 422 | `errors` or `details` (`{"issues": [...]}` on publish) | Schema validation failure, missing/malformed `If-Match` or `Idempotency-Key`, non-null asset ref, unpublishable draft, invalid cursor/upgrade/note/attempt payload |
| `conflict` | 409 | — | Integrity conflict, max assessment attempts exceeded (`"Assessment attempt limit reached"`), answer-required block lacking passed attempt (`"Answer-required block has no successful attempt"`), or target release already enrolled on upgrade (`"Target release already enrolled"`) |
| `service_unavailable` | 503 | — | Postgres or Redis outage (fail closed on actor check and draft-ops limiter) |

### 2.2 Permission Amendments to Contract 01

- **`course.create`:** Added to `_CREATE` (`creator`, `admin`, `owner` roles). `viewer` and
  `learner` do not hold `course.create` and receive `403 forbidden` on `POST /api/v1/courses`.
- **`learning.write` on `POST /api/v1/enrollments`:** Enrolling requires BOTH `learning.write`
  and `release.read` on the pinned release, so `viewer` receives `403 forbidden` when
  attempting to enroll.
- **Legacy `"member"` role dropped:** Canonical membership roles are `viewer`, `learner`,
  `creator`, `admin`, `owner`.

### 2.3 Role Permission Matrix (Slice 1)

| Role | `course.create` | `course.edit` / `course.publish` | `release.read` | `learning.read` | `learning.write` |
|---|---|---|---|---|---|
| `viewer` | No (403) | No (403) | Yes (same workspace) | No (403) | No (403) |
| `learner` | No (403) | No (403) | Yes (same workspace) | Yes (own enrollments only) | Yes (own enrollments only) |
| `creator` | Yes | Own courses only (peer in org -> 403) | Yes (same workspace) | Yes (own enrollments only) | Yes (own enrollments only) |
| `admin` / `owner` | Yes | Own courses + org-workspace courses (personal peer -> 404) | Yes (same workspace) | Own enrollments only (peer -> 404) | Own enrollments only (peer -> 404) |

Note on `course.edit` / `course.publish` in organization workspaces: `creator` may edit or
publish only courses where `course.owner_id == actor.user_id`; another `creator` in the same
organization workspace receives `403 forbidden`. Organization `admin` and `owner` may edit
or publish any course in that organization workspace. Publishing also requires `VerifiedActor`
(`email_verified == true`, else `403 email_not_verified`).

---

## 3. Concurrency, Headers & Rate Limits

### 3.1 `ETag` and `If-Match` Optimistic Concurrency

- **Response `ETag`:** Returned on `POST /api/v1/courses`, `GET /api/v1/courses/{course_id}`,
  `PATCH /api/v1/courses/{course_id}`, and `POST /api/v1/courses/{course_id}/ops` as
  `"<revision>"` (for example, `"1"`).
- **Request `If-Match`:** Required on `PATCH /api/v1/courses/{course_id}`,
  `POST /api/v1/courses/{course_id}/ops`, and `POST /api/v1/courses/{course_id}/publish`.
  - Must match regex `"[1-9][0-9]*"` strictly (double-quoted positive integer; no `W/` weak
    tags, no `"0"`, no unquoted integer).
  - Missing or malformed `If-Match` returns `422 validation_error`.
  - Revision mismatch returns `412 revision_conflict` with `details: {"revision": <current>}`.

### 3.2 Draft Ops Rate Limit

- **Route:** `POST /api/v1/courses/{course_id}/ops`
- **Limit:** `120` requests per `60` s fixed window per `user_id`.
- **Redis key:** `mt:rl:draft-ops:<user_id>` (60 s TTL).
- **Execution order:** After caller authentication (`CurrentActor`), the rate limiter hit and
  `If-Match` parsing execute **before** course lookup or authorization. An unauthorized
  caller or malformed `If-Match` still consumes rate-limit budget; malformed `If-Match` returns
  `422 validation_error` before course authorization.
- **Exceed / Outage:** Exceeding 120 requests returns `429 rate_limited` with `Retry-After`
  header and `retry_after_seconds`. Redis error or missing rate-limit store fails closed with
  `503 service_unavailable`.

### 3.3 `Idempotency-Key` & Command Serialization

- **Required on:**
  - `POST /api/v1/enrollments` (`operation = "enroll"`)
  - `PUT /api/v1/enrollments/{enrollment_id}/progress` (`operation = "progress"`)
  - `POST /api/v1/enrollments/{enrollment_id}/attempts` (`operation = "attempt"`)
  - `POST /api/v1/enrollments/{enrollment_id}/upgrade` (`operation = "upgrade"`)
- **Format:** `Idempotency-Key` header length `1..200` characters. Missing, empty, or `> 200`
  characters returns `422 validation_error`.
- **Serialization:** Mutating learning commands acquire a PostgreSQL transaction-scoped
  advisory lock `SELECT pg_advisory_xact_lock(:lock)` before locking the enrollment row
  `FOR UPDATE`, where `:lock` is the signed 64-bit big-endian integer from the first 8 bytes
  of `SHA-256(f"{actor.workspace_id}:{actor.user_id}")`.
- **Replay & Conflict:** Stored in `learning_commands` keyed by
  `(workspace_id, actor_id, operation, idempotency_key)` with canonical `request_digest`
  (`SHA-256` of `json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)`).
  - Same key + same `request_digest`: replays stored JSON result with the route's normal
    success status without re-executing mutations or duplicating attempts/outbox events.
  - Same key + different `request_digest`: returns `409 idempotency_conflict`.
- **Body Size:** Requests over 2 MiB (`2,097,152` bytes) return `413 payload_too_large`
  (Contract 01 section 5).

---

## 4. Route Table (Exact Slice-1 Operation Set)

All routes carry prefix `/api/v1`. Every route below requires a valid user Bearer token
(unauthenticated -> `401 unauthenticated`). **No grading HTTP route exists.**

### 4.1 Courses & Releases

| Method | Path | Auth & Gate | Request / Query | Success | Errors |
|---|---|---|---|---|---|
| `GET` | `/api/v1/courses` | `CurrentActor` + `course.edit` (non-admin filtered to own courses) | `?limit=25` (`1..100`), `?cursor` | `200` `{"items": [DraftView], "next_cursor": str \| null}` | `401`, `403`, `422` |
| `POST` | `/api/v1/courses` | `CurrentActor` + `course.create` | `CourseInput` (`extra=forbid`) | `201` `DraftView` + `ETag` | `401`, `403`, `422` |
| `GET` | `/api/v1/courses/accessible` | `CurrentActor` (unverified allowed; enrolled courses in workspace) | `?limit=25` (`1..100`), `?cursor` | `200` `{"items": [AccessibleCourse], "next_cursor": str \| null}` | `401`, `422` |
| `GET` | `/api/v1/courses/{course_id}` | `CurrentActor` + `course.edit` (owner or org admin; same workspace) | — | `200` `DraftView` + `ETag` | `401`, `403`, `404`, `422` |
| `PATCH` | `/api/v1/courses/{course_id}` | `CurrentActor` + `course.edit` + license policy | `If-Match`; `CoursePatch` (`extra=forbid`) | `200` `DraftView` + `ETag` | `401`, `403`, `404`, `412`, `422` |
| `POST` | `/api/v1/courses/{course_id}/ops` | `CurrentActor` + `draft-ops` rate limit + `If-Match` before `course.edit` + license policy | `If-Match`; `{"ops": [dict, ...]}` (`1..200`, `extra=forbid`) | `200` `OpsResponse` + `ETag` | `401`, `403`, `404`, `412`, `422` (`validation_error` / `op_invalid`), `429`, `503` |
| `POST` | `/api/v1/courses/{course_id}/validate` | `CurrentActor` + `course.edit` | — | `200` `ValidationReport` | `401`, `403`, `404`, `422` |
| `GET` | `/api/v1/courses/{course_id}/preview` | `CurrentActor` + `course.edit` | `?lesson_id` (`UUID`, optional) | `200` projected `DraftView` (no `lesson_id`) or projected lesson (`lesson_id` set) | `401`, `403`, `404`, `422` |
| `POST` | `/api/v1/courses/{course_id}/publish` | `VerifiedActor` + `course.publish` + license policy | `If-Match` | `201` `ReleaseView` | `401`, `403` (`forbidden` / `email_not_verified`), `404`, `412`, `422` |
| `GET` | `/api/v1/courses/{course_id}/releases` | `CurrentActor` + `course.edit` | `?limit=25` (`1..100`), `?cursor` | `200` `{"items": [ReleaseView], "next_cursor": str \| null}` | `401`, `403`, `404`, `422` |
| `GET` | `/api/v1/courses/{course_id}/releases/diff` | `CurrentActor` + `course.edit` | `?from_release_id=<UUID>&to_release_id=<UUID>` (both required, same course) | `200` `ReleaseDiff` | `401`, `403`, `404`, `422` |
| `GET` | `/api/v1/releases/{release_id}` | `CurrentActor` + `release.read` (same workspace) | — | `200` `ReleaseView` | `401`, `403`, `404`, `422` |
| `GET` | `/api/v1/releases/{release_id}/lessons/{lesson_id}` | `CurrentActor` + `release.read` (same workspace) | — | `200` projected lesson object | `401`, `403`, `404`, `422` |

### 4.2 Learning & Enrollments

All `/enrollments/{enrollment_id}*` routes enforce `check_owner` (`workspace_id == actor.workspace_id`
AND `learner_id == actor.user_id`, else `404 not_found`) and re-check `release.read` on the
pinned `release_id` (an enrollment is never a transferable source grant).

| Method | Path | Auth & Gate | Request / Query | Success | Errors |
|---|---|---|---|---|---|
| `POST` | `/api/v1/enrollments` | `CurrentActor` + `learning.write` + `release.read` | `Idempotency-Key`; `{"release_id": UUID}` (`extra=forbid`) | `201` `EnrollmentView` | `401`, `403`, `404`, `409` (`idempotency_conflict`), `422` |
| `GET` | `/api/v1/enrollments` | `CurrentActor` + `learning.read` (own enrollments in workspace) | `?limit=25` (`1..100`), `?cursor`, `?summary=false` | `200` `{"items": [EnrollmentView \| EnrollmentSummary], "next_cursor": str \| null}` | `401`, `403`, `422` |
| `GET` | `/api/v1/enrollments/{enrollment_id}` | `CurrentActor` + `learning.read` + `check_owner` + `release.read` | — | `200` `EnrollmentView` | `401`, `403`, `404`, `422` |
| `GET` | `/api/v1/enrollments/{enrollment_id}/lessons/{lesson_id}` | `CurrentActor` + `learning.read` + `check_owner` + `release.read` | — | `200` `LessonReadView` | `401`, `403`, `404`, `422` |
| `PUT` | `/api/v1/enrollments/{enrollment_id}/progress` | `CurrentActor` + `learning.write` + `check_owner` + `release.read` | `Idempotency-Key`; `ProgressInput` (`extra=forbid`) | `200` progress view | `401`, `403`, `404`, `409` (`conflict` / `idempotency_conflict`), `422` |
| `POST` | `/api/v1/enrollments/{enrollment_id}/attempts` | `CurrentActor` + `learning.write` + `check_owner` + `release.read` | `Idempotency-Key`; `AttemptInput` (`extra=forbid`) | `200` `AttemptView` | `401`, `403`, `404`, `409` (`conflict` / `idempotency_conflict`), `422` |
| `GET` | `/api/v1/enrollments/{enrollment_id}/attempts` | `CurrentActor` + `learning.read` + `check_owner` + `release.read` | `?lesson_id=<UUID>&block_id=<UUID>&limit=25&cursor` (`lesson_id` & `block_id` required; `block_id` must be `quiz.*`) | `200` `{"items": [AttemptView], "next_cursor": str \| null}` | `401`, `403`, `404`, `422` |
| `GET` | `/api/v1/enrollments/{enrollment_id}/notes/{block_id}` | `CurrentActor` + `learning.read` + `check_owner` + `release.read` | — | `200` `NoteView` | `401`, `403`, `404`, `422` |
| `PUT` | `/api/v1/enrollments/{enrollment_id}/notes/{block_id}` | `CurrentActor` + `learning.write` + `check_owner` + `release.read` | `NoteInput` (`extra=forbid`) | `200` `NoteView` | `401`, `403`, `404`, `422` |
| `POST` | `/api/v1/enrollments/{enrollment_id}/upgrade-preview` | `CurrentActor` + `learning.read` + `check_owner` + `release.read` (current & target) | `UpgradeInput` (`extra=forbid`) | `200` `UpgradePreview` | `401`, `403`, `404`, `422` |
| `POST` | `/api/v1/enrollments/{enrollment_id}/upgrade` | `CurrentActor` + `learning.write` + `check_owner` + `release.read` (current & target) | `Idempotency-Key`; `UpgradeInput` (`extra=forbid`) | `200` `EnrollmentView` | `401`, `403`, `404`, `409` (`conflict` / `idempotency_conflict`), `422` |

---

## 5. Content Model, Draft Ops, View Shapes & Cursor Pagination

### 5.1 Content Bounds, Safety & Block Types

- **Course bounds (`CourseInput`):** `title` (`1..1000`), `description` (`0..20000`), `cover_asset_id` (`UUID | null`, must be `null` in Slice 1), `topic` (`0..60`), `level` (`beginner | intermediate | advanced`, default `"beginner"`), `language` (`1..20`, default `"en"`), `visibility` (`private | unlisted | public`, default `"private"`), `modules` (`0..1000`), `lessons` (`0..1000` per module), `blocks` (`0..1000` per lesson), `topics` (`0..5` per lesson, each `<= 40` chars), `objectives` (`0..100`), `prerequisites` (`0..100` existing module/lesson UUIDs), `estimated_minutes` (`1..100000 | null`), `license` (`{id, attribution, allow_edit, allow_remix, allow_export}`), `assessment_policy` (`{max_attempts: 1..100 (default 3), feedback: "immediate" | "after_completion" (default "immediate")}`).
- **16 Block Types (`BLOCK_SCHEMAS`):** `heading`, `rich_text`, `callout`, `divider`, `quote`, `image`, `file_embed`, `video`, `code`, `diagram`, `quiz.single_choice`, `quiz.multiple_choice`, `quiz.true_false`, `quiz.fill_blank`, `flashcards`, `reflection`.
  - Every block uses `StrictModel` (`extra="forbid"`), `schemaVersion: 1`, `visibility: "learner" | "instructor"` (default `"learner"`), optional `presentation`, `completionPolicy` (`mode: "view" | "answer" | "manual"`, `required: bool`), and `sourceRefs`.
  - `completionPolicy.mode == "answer"` is permitted **only** on `quiz.*` blocks.
  - **Markdown safety:** HTML-unescapes and rejects `<\s*/?\s*[a-z!]`, `(javascript|vbscript|data):`, and remote markdown images `![...](http(s)?:?//...)`.
  - **Diagram safety:** `format: "mermaid"`; strips safe arrows (`-->`, `==>`, `-.->`, `<-->`, `<--`) then rejects `\b(click|href|callback|call|classDef|style|linkStyle)\b`, `%%\s*\{`, `<`, `>`, `javascript:`, `https?://`.
  - **Video URL allowlist:** `https` only, host in `{"www.youtube.com", "www.youtube-nocookie.com", "player.vimeo.com"}`, port `null | 443`, path matching `/(embed/[a-zA-Z0-9_-]+|video/[0-9]+)`, no userinfo/query/fragment.
- **12 Draft Op Types (`POST /api/v1/courses/{course_id}/ops`):**
  `add_module`, `update_module`, `move_module`, `remove_module`, `add_lesson`, `update_lesson`,
  `move_lesson`, `remove_lesson`, `add_block`, `update_block`, `move_block`, `remove_block`.
  Applied atomically in order (`1..200` ops) on a deep copy; any failure aborts with `422 op_invalid`
  (`details: {"index": int, "reason": str}`) leaving DB `revision` and `content` unchanged.

### 5.2 Cursor Pagination

All paginated endpoints return:
```json
{"items": ["..."], "next_cursor": "str | null"}
```
`next_cursor` encodes the last returned row's UUID as URL-safe base64 **without** `=` padding
(`base64.urlsafe_b64encode(str(row_id).encode()).decode().rstrip("=")`). Query inputs accept
both padded and unpadded base64url UUID strings; malformed cursors return `422 validation_error`.
`limit` accepts `1..100` (default `25`).

### 5.3 Exact View JSON Shapes

**`DraftView`** (returned by `POST /courses`, `GET /courses`, `GET /courses/{id}`, `PATCH /courses/{id}`, and `GET /courses/{id}/preview` without `lesson_id` with learner-projected modules; note `exclude_none=True` omits null optional fields inside `content` while keeping top-level fields below):
```json
{
  "id": "<course_uuid>",
  "workspace_id": "<workspace_uuid>",
  "revision": 1,
  "imported": false,
  "title": "Course title",
  "description": "",
  "topic": "",
  "level": "beginner",
  "language": "en",
  "visibility": "private",
  "objectives": [],
  "prerequisites": [],
  "license": {
    "id": "all-rights-reserved",
    "attribution": [],
    "allow_edit": true,
    "allow_remix": false,
    "allow_export": false
  },
  "assessment_policy": {
    "max_attempts": 3,
    "feedback": "immediate"
  },
  "modules": []
}
```

**`OpsResponse`** (`POST /courses/{course_id}/ops` `200`, plus `ETag: "<revision>"`):
```json
{
  "revision": 2,
  "content": {"...": "normalized CourseInput dict"}
}
```

**`ValidationReport`** (`POST /courses/{course_id}/validate` `200`):
```json
{
  "valid": false,
  "issues": [
    {
      "code": "empty_course | asset_required | empty_lesson | listing_not_available | validation_error",
      "path": "modules | visibility | content | <lesson_uuid> | <block_uuid>",
      "message": "Human-readable explanation"
    }
  ]
}
```
Issue codes emitted by `validate_course`:
- `"empty_course"` (`path: "modules"`) when the course has zero lessons.
- `"asset_required"` (`path: "<block_uuid>"`) when an `image` or `file_embed` block has `asset_id: null`.
- `"empty_lesson"` (`path: "<lesson_uuid>"`) when `learner_projection(lesson["blocks"])` is empty.
- `"listing_not_available"` (`path: "visibility"`) when `visibility == "public"` (blocks publication until catalog lands).

**`ReleaseView`** (`POST /courses/{id}/publish` `201`, `GET /courses/{id}/releases`, `GET /releases/{id}`):
Never includes `visibility == "instructor"` blocks or `"answer"` / `"explanation"` keys.
`content_hash` is the SHA-256 hex digest of `json.dumps(reader_outline(snapshot), sort_keys=True, separators=(",", ":"))`
so answer keys never alter `content_hash`.
```json
{
  "id": "<release_uuid>",
  "course_id": "<course_uuid>",
  "workspace_id": "<workspace_uuid>",
  "release_number": 1,
  "content_hash": "<64-char sha256 hex>",
  "published_at": "2026-11-14T09:30:15.123456+00:00",
  "title": "Course title",
  "description": "",
  "topic": "",
  "level": "beginner",
  "language": "en",
  "visibility": "private",
  "objectives": [],
  "prerequisites": [],
  "license": {"...": "..."},
  "assessment_policy": {"max_attempts": 3, "feedback": "immediate"},
  "modules": []
}
```

**`ReleaseDiff`** (`GET /courses/{course_id}/releases/diff` `200`):
```json
{
  "from_release_id": "<release_uuid>",
  "to_release_id": "<release_uuid>",
  "added_block_ids": ["<block_uuid>"],
  "removed_block_ids": ["<block_uuid>"],
  "changed_block_ids": ["<block_uuid>"],
  "outline_changed": true
}
```

**`AccessibleCourse`** (`GET /courses/accessible` `200`; Slice 1 includes `enrolled` courses in `actor.workspace_id` only):
```json
{
  "id": "<course_uuid>",
  "title": "Course title",
  "creator_display_name": "Creator Name",
  "module_count": 2,
  "enrolled": true,
  "grant_source": "enrolled",
  "release_id": "<latest_same_workspace_release_uuid | null>"
}
```

**`EnrollmentView`** (`POST /enrollments` `201`, `GET /enrollments` `200`, `GET /enrollments/{id}` `200`, `POST /enrollments/{id}/upgrade` `200`):
```json
{
  "id": "<enrollment_uuid>",
  "release_id": "<release_uuid>",
  "course_id": "<course_uuid>",
  "learner_id": "<user_uuid>",
  "status": "active | completed",
  "resume_lesson_id": "<lesson_uuid | null>",
  "completed_lesson_ids": ["<lesson_uuid>"],
  "progress_percent": 0.0
}
```

**`EnrollmentSummary`** (`GET /enrollments?summary=true` `200` — `EnrollmentView` fields plus):
```json
{
  "id": "<enrollment_uuid>",
  "release_id": "<release_uuid>",
  "course_id": "<course_uuid>",
  "learner_id": "<user_uuid>",
  "status": "active | completed",
  "resume_lesson_id": "<lesson_uuid | null>",
  "completed_lesson_ids": ["<lesson_uuid>"],
  "progress_percent": 50.0,
  "current_lesson_id": "<lesson_uuid | null>",
  "current_lesson_title": "Lesson 1 | null",
  "module_title": "Module 1 | null",
  "percent": 50.0,
  "last_activity_at": "2026-11-14T09:35:00+00:00 | null",
  "counts": {
    "modules": 1,
    "lessons": 2,
    "assessments": 1
  }
}
```

**`LessonReadView`** (`GET /enrollments/{enrollment_id}/lessons/{lesson_id}` `200`):
`lesson` is learner-projected (instructor blocks, `"answer"`, and `"explanation"` removed).
```json
{
  "enrollment_id": "<enrollment_uuid>",
  "release_id": "<release_uuid>",
  "lesson": {"id": "<lesson_uuid>", "title": "...", "position": 0, "blocks": []},
  "asset_refs": [],
  "progress": {
    "completed_block_ids": ["<block_uuid>"],
    "resume_block_id": "<block_uuid | null>",
    "practice_state": {
      "<flashcard_block_uuid>": {"<card_id>": "again | unsure | confident"}
    }
  },
  "assessment_policy": {"max_attempts": 3, "feedback": "immediate"}
}
```

**Progress Response** (`PUT /enrollments/{enrollment_id}/progress` `200`):
```json
{
  "enrollment_id": "<enrollment_uuid>",
  "release_id": "<release_uuid>",
  "lesson_id": "<lesson_uuid>",
  "completed_block_ids": ["<block_uuid>"],
  "practice_state": {},
  "completed_lesson_ids": ["<lesson_uuid>"],
  "progress_percent": 100.0,
  "resume_lesson_id": "<lesson_uuid>"
}
```
Validation & completion rules:
- `completed_block_ids` and `resume_block_id` must belong to the pinned `lesson_id` (else `422 validation_error`).
- `practice_state` validates flashcard block parentage, card IDs, and ratings (`again | unsure | confident`, else `422 validation_error`), merging per card without overwriting unmentioned cards.
- Newly completed blocks with completion mode `"answer"` require at least one passed `Attempt` (else `409 conflict`, `"Answer-required block has no successful attempt"`).
- Completion uses union semantics across saves and writes one `learning_activity` row (`kind = "block"`) per newly completed block only.

**`AttemptView`** (`POST /enrollments/{id}/attempts` `200`, `GET /enrollments/{id}/attempts` `200`):
**Never** includes `Attempt.response` or raw `"answer"` keys.
```json
{
  "id": "<attempt_uuid>",
  "enrollment_id": "<enrollment_uuid>",
  "release_id": "<release_uuid>",
  "lesson_id": "<lesson_uuid>",
  "block_id": "<block_uuid>",
  "attempt_number": 1,
  "score": 1.0,
  "max_score": 1.0,
  "passed": true,
  "feedback": {
    "message": "Correct | Try again | Incorrect | Response recorded",
    "correct": true,
    "explanation": "Optional string when policy permits and explanation is non-empty"
  },
  "submitted_at": "2026-11-14T09:36:00+00:00"
}
```
Policy-controlled `feedback` rules:
- `POST /attempts` (`submit_attempt`):
  - If `assessment_policy.feedback == "immediate"` OR the target `lesson_id` is already in `enrollment.completed_lesson_ids`: `{"message": "Correct" if passed else "Try again", "correct": passed}` plus `"explanation": explanation` when the grading block has a non-empty `explanation`.
  - If `assessment_policy.feedback == "after_completion"` and the target `lesson_id` is NOT yet completed (completion of a different lesson does NOT unlock it): `{"message": "Response recorded"}` (omits both `correct` and `explanation`).
  - Replaying the same `Idempotency-Key` returns its originally stored response.
- `GET /attempts` (`list_attempts`):
  - When `assessment_policy.feedback == "after_completion"` AND the target `lesson_id` is in `enrollment.completed_lesson_ids`, projects `{"message": "Correct" if attempt.passed else "Incorrect", "correct": attempt.passed}` plus `"explanation": explanation` when non-empty.
  - Otherwise returns the stored `attempt.feedback` (with `correct` and `explanation` still hidden until the target lesson completes).
- Chat quiz grading (`quiz.grade` / `learner_service.grade_quiz`) calls `submit_attempt` only for answers that map to a lesson `quiz.*` block; questions generated from a `rich_text` passage have no lesson quiz block, are graded in chat, return `"recorded": false`, and create no `Attempt` row (so mastery and lesson progress count only block-backed attempts).

**`NoteView`** (`GET/PUT /enrollments/{enrollment_id}/notes/{block_id}` `200`):
```json
{
  "enrollment_id": "<enrollment_uuid>",
  "block_id": "<block_uuid>",
  "text": "",
  "reflection": "",
  "bookmarked": false,
  "updated_at": "2026-11-14T09:37:00+00:00 | null"
}
```
Writing non-empty `reflection` on any block whose `type != "reflection"` fails with `422 validation_error`.

**`UpgradePreview`** (`POST /enrollments/{enrollment_id}/upgrade-preview` `200`):
```json
{
  "enrollment_id": "<enrollment_uuid>",
  "from_release_id": "<old_release_uuid>",
  "to_release_id": "<new_release_uuid>",
  "carried_block_ids": ["<new_block_uuid>"],
  "reset_block_ids": ["<new_block_uuid>"],
  "mapping": {"<old_block_uuid>": "<new_block_uuid>"}
}
```
Target release must belong to the same `course_id` with `target.release_number > current.release_number` (else `422 validation_error`). `mapping` must be injective from `old_blocks` to `new_blocks` (else `422 validation_error`). Completed blocks carry forward only when `(type, schemaVersion, data, completionPolicy)` — including protected `answer` and `explanation` keys — match identically; otherwise they move to `reset_block_ids`. Old `Attempt` and `PrivateNote` rows remain on the old `release_id` and are never rewritten or copied.

---

## 6. Outbox Events

Events are inserted into `outbox_events` inside the same database transaction as the domain write
(atomic rollback if the transaction fails). `outbox_events.idempotency_key` is `String(256)` while
`learning_commands.idempotency_key` is `String(200)` so prefixed keys up to 209 chars fit cleanly.

**Privacy Guard (`append_event`):** Rejects any top-level payload key matching (case-insensitive)
`password`, `token`, `answer`, `notes`, `reflection`, `content`, or `prompt` with `422 validation_error`.
Also rejects `idempotency_key` empty or `> 256` chars with `422 validation_error`, and reuses with a
different canonical payload digest with `409 idempotency_conflict`.

| `event_type` | Producer | `subject_kind` | `subject_id` | `idempotency_key` | `payload` keys |
|---|---|---|---|---|---|
| `course.release_published.v1` | `POST /courses/{id}/publish` | `"release"` | `release.id` | `f"publish:{course_id}:{draft_revision}"` | `{"course_id": str, "release_id": str, "release_number": int}` |
| `learning.attempt_submitted.v1` | `POST /enrollments/{id}/attempts` | `"enrollment"` | `enrollment.id` | `SHA-256(canonical ["attempt", idempotency_key])` | `{"attempt_id": str, "enrollment_id": str, "release_id": str, "lesson_id": str, "block_id": str}` |
| `learning.progress_updated.v1` | `PUT /enrollments/{id}/progress` | `"enrollment"` | `enrollment.id` | `f"progress:{idempotency_key}"` (max 209 chars) | `{"enrollment_id": str, "release_id": str, "lesson_id": str}` |
| `learning.progress_updated.v1` | `POST /enrollments/{id}/upgrade` | `"enrollment"` | `enrollment.id` | `f"upgrade:{idempotency_key}"` (max 208 chars) | `{"enrollment_id": str, "release_id": str}` |

Only `outbox_events`, `append_event`, and `dispatch_events` (`FOR UPDATE SKIP LOCKED`) are included
in Slice 1; background workers and consumers are deferred.

---

## 7. Deferred Beyond Slice 1

Explicitly out of scope for Slice 1 (`mytutoros-api` Plan 2):
- **Assets & Media:** asset uploads, S3 presigned URLs, quarantine/ClamAV scanning, `asset_refs` resolution (`asset_refs` stays `[]`; non-null asset refs rejected `422 validation_error`).
- **Sharing & Cross-Workspace Reads:** `course_grants`, `course_invites`, `CourseGrant` evaluators, cross-workspace `GET /courses/accessible` or `GET /releases/{id}`.
- **Retention & Dispositions:** `guard_release`, `instruction_dispositions` exceptions.
- **Public Catalog & Moderation:** `public` catalog listings, `listing_checks_failed`, moderation queues (`visibility: "public"` emits `listing_not_available` and blocks publishing).
- **Portability:** `.coursepkg` bundle export and import endpoints.
- **Activity & Mastery Endpoints:** `GET /api/v1/me/streak`, `GET /api/v1/recommendations`, `/mastery/topics`.
- **Agent Proposals:** `draft_proposals`, `proposal_stale` (`409` / `422`), `propose_*` staging endpoints/MCP tools.
- **Outbox Consumers:** `event_receipts` (`consume_event`), consumer handlers, and background outbox dispatcher workers.
