# Plan 2: BE courses and learning slice (`mytutoros-api`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the deterministic courses authoring, immutable release publishing, objective grading, enrollment, lesson progress, flashcard practice, private notes, release upgrade, and transactional outbox slice in `mytutoros-api`, backed by Postgres and Redis.

**Architecture:** Synchronous SQLAlchemy 2.1 models (`app/models/`) with explicit Alembic migration `0002_courses_learning.py` (including PostgreSQL `BEFORE UPDATE` immutability triggers), pure service modules (`app/services/`) with zero FastAPI imports so future MCP tools reuse them directly, and plain `def` FastAPI routes (`app/routers/`) under `/api/v1` using Plan 1's `SessionDep`, `CurrentActor`, `VerifiedActor`, `RateLimiter`, and RFC 9457 `ApiError` handlers. All workspace isolation uses `Actor.workspace_id` (`wid` JWT claim); cross-workspace reads/writes return `404 not_found`.

**Tech Stack:** Python 3.12, uv, FastAPI 0.162.0, Pydantic v2, SQLAlchemy 2.1.6, psycopg 3.3.3, Alembic 1.18.4, redis 6.4.0, pytest 9.1.1, ruff 0.16.0, Docker Compose (Postgres 17 on 5433, Redis 7 on 6379).

**Spec:** `docs/superpowers/specs/2026-11-14-three-repo-split-design.md` (sections 7, 8.1-8.3, 10, 11.2, 13, 16 phase P3, 17); `docs/contracts/01-be-foundation.md`; `docs/contracts/02-agent-api.md` (sections 8-9).

**Repo:** `C:\Users\LENOVO\Desktop\mytutoros-api`

**Branch:** `feat/be-courses-learning` created off the head of `feat/be-foundation` (commit `351bc61`; Plan 1 is not yet merged into `main`). Never push.

**Behavior source:** Monolith platform code in `C:\Users\LENOVO\Desktop\my-tutor-os\application\mytutoros\platform\` (`P` below) and monolith tests in `C:\Users\LENOVO\Desktop\my-tutor-os\application\tests\platform\` (`T` below). Where the inventory and monolith code disagree, monolith code wins.

---

## Decisions this plan makes beyond the spec

1. **Assets deferred out of Slice 1 (CTO decision 1).** Reject any non-null `cover_asset_id`, block `asset_id`, or `captions_asset_id` with `422 validation_error` (`"Asset delivery is not configured in this slice"`). Drafts may still include `image` and `file_embed` blocks with `asset_id=None`, and `validate_course` emits an `asset_required` issue so they cannot publish until the assets slice lands.
2. **Explicit `course.create` permission (CTO decision 2).** Add `"course.create"` to `_CREATE` (`creator`, `admin`, `owner`) in `app/core/permissions.py` and gate `POST /api/v1/courses` with `require(actor, "course.create")` instead of monolith's raw role-name check. Update `tests/test_current_actor.py::test_permissions_match_today` and record as a Contract 01 amendment.
3. **Same-workspace only in Slice 1 (CTO decision 3).** Any course, release, or enrollment outside `actor.workspace_id` returns `404 not_found`, never `403 forbidden`. Cross-workspace `CourseGrant` reads and `guard_release` retention checks are deferred.
4. **Canonical `workspace_id` in JSON payloads (CTO decision 4).** Use `workspace_id` instead of monolith `tenant_id` across `DraftView`, `ReleaseView`, and database columns (`courses`, `course_releases`, `enrollments`, `learning_commands`, `learning_activity`, `outbox_events`).
5. **Public visibility blocked at validation/publish (CTO decision 5).** Schema and DB `CHECK` accept `private | unlisted | public`, but `validate_course` emits `{"code": "listing_not_available", "path": "visibility", "message": "Public catalog listings are not available yet"}` when `visibility == "public"`, blocking publication until the catalog slice lands.
6. **Outbox key width vs learning command key width (CTO decision 6).** Widen `outbox_events.idempotency_key` to `String(256)` while keeping `learning_commands.idempotency_key` at `String(200)` so `"progress:" + key` (up to 209 chars) and `"upgrade:" + key` (up to 208 chars) never overflow `outbox_events`.
7. **Activity table and enrollment summary included (CTO decision 7).** Include `learning_activity` in migration `0002`, record `"block"` and `"attempt"` rows, and support `?summary=true` on `GET /api/v1/enrollments`. Defer `/me/streak`, `/recommendations`, `/mastery/topics`, proposals, grants, invites, packages, exports, assets, and catalog.
8. **JSONB `content` and `snapshot` with strict Pydantic v2 validation (CTO decision 8).** Keep monolith JSONB storage and `StrictModel` (`extra="forbid"`) rather than normalizing modules/lessons/blocks into relational tables.
9. **Outbox table + poll helper only (CTO decision 9).** Implement `outbox_events`, `append_event`, and `dispatch_events` (`FOR UPDATE SKIP LOCKED`); defer `event_receipts`, consumers, and worker processes.
10. **Error code `op_invalid` added now (CTO decision 10).** Add `"op_invalid": 422` to `STATUS_BY_CODE` in `app/core/errors.py`. Defer `proposal_stale` and `listing_checks_failed`.
11. **Role mapping in ported tests (CTO decision 11).** Replace monolith's `"member"` membership role with `"learner"` in all ported tests (`ck_memberships_role`).
12. **Service-private grading blocks (CTO decision 12).** `get_grading_block` and protected-answer helpers live only in `app/services/`; no HTTP route may expose them, and `app/services/*` never import FastAPI so MCP tools can call them directly.
13. **Sync SQLAlchemy and plain `def` routes (plan addition, matching Plan 1).** All new routes use `def` with `SessionDep` and sync `RateLimiter` (ruling R22).
14. **Cursor and ETag formats (plan addition).** Cursor pagination encodes the last row UUID as URL-safe base64 without `=` padding (`base64.urlsafe_b64encode(str(id).encode()).decode().rstrip("=")`), accepting padded or unpadded cursors on input. `ETag` format is `f'"{revision}"'`; `If-Match` must match `r'"[1-9][0-9]*"'`.
15. **Advisory lock key derivation (plan addition).** `int.from_bytes(hashlib.sha256(f"{actor.workspace_id}:{actor.user_id}".encode()).digest()[:8], "big", signed=True)` passed to `SELECT pg_advisory_xact_lock(:lock)`.

---

## Global Constraints

- **Stack & tooling:** Python `==3.12.*`, uv, Ruff line length `120` (`ruff check .` and `ruff format --check .`), pytest `--strict-markers` (`uv run pytest -W error -m "not live"`). Run tests sequentially against compose (`docker compose up -d --wait`); never run test suites concurrently (shared `mytutoros_api_test` DB).
- **Error envelope:** `application/problem+json` `{type: "about:blank", title, status, detail, instance, request_id, code[, details][, errors][, retry_after_seconds]}`; `X-Request-ID` echoed on every response; DB outage -> `503 service_unavailable`; Redis outage -> `503 service_unavailable`; `IntegrityError` -> `409 conflict`.
- **Content blocks (`BLOCK_SCHEMAS`):** 16 exact types (`heading`, `rich_text`, `callout`, `divider`, `quote`, `image`, `file_embed`, `video`, `code`, `diagram`, `quiz.single_choice`, `quiz.multiple_choice`, `quiz.true_false`, `quiz.fill_blank`, `flashcards`, `reflection`), `StrictModel` (`extra="forbid"`), `schemaVersion == 1`, `visibility` in `{"learner", "instructor"}` (default `"learner"`), `completionPolicy.mode == "answer"` only on `quiz.*`.
- **Markdown & Diagram safety:** `safe_markdown` HTML-unescapes and rejects `<\s*/?\s*[a-z!]`, `(javascript|vbscript|data):`, and remote markdown images `![...](http(s)?:?//...)`. `Diagram` (`format: "mermaid"`) strips safe arrows (`-->`, `==>`, `-.->`, `<-->`, `<--`) then rejects `\b(click|href|callback|call|classDef|style|linkStyle)\b`, `%%\s*\{`, `<`, `>`, `javascript:`, `https?://`. `Video.url` allows only `https` with host in `{"www.youtube.com", "www.youtube-nocookie.com", "player.vimeo.com"}`, port `None | 443`, path `/(embed/[a-zA-Z0-9_-]+|video/[0-9]+)`, no userinfo/query/fragment.
- **Course limits:** `title` 1..1000, `description` <=20,000, `topic` <=60, `level` in `beginner|intermediate|advanced`, `language` 1..20, `visibility` in `private|unlisted|public`, `modules` <=1000, `lessons` <=1000/module, `blocks` <=1000/lesson, `topics` <=5/lesson (<=40 chars each), `objectives` <=100, `prerequisites` <=100 existing module/lesson UUIDs, `estimated_minutes` 1..100,000, `assessment_policy.max_attempts` 1..100 (default 3), `assessment_policy.feedback` in `immediate|after_completion` (default `"immediate"`).
- **Draft ops:** `ops` 1..200 raw dicts; 12 op types; `POST /api/v1/courses/{id}/ops` rate limit `120` per `60` s per `user_id` (`mt:rl:draft-ops:<user_id>`); rate limit + `If-Match` parsing execute before course authorization; failure -> `422 op_invalid` with `details={"index": int, "reason": str}` leaving `revision` and `content` unchanged.
- **Publishing & releases:** `VerifiedActor` + `course.publish`; `FOR UPDATE` on draft; idempotent on `(course_id, draft_revision)`; `content_hash` = SHA-256 of canonical JSON of `reader_outline(snapshot)` (`sort_keys=True, separators=(",", ":")`); `course_releases`, `release_answers`, and `learning_attempts` protected by BOTH ORM `before_update` `ValueError` and Postgres `BEFORE UPDATE` triggers.
- **Reader projection & privacy:** `learner_projection` drops `visibility == "instructor"` blocks and recursively removes `"answer"` and `"explanation"`. `AttemptView` never returns `response`. `check_owner` requires `workspace_id == actor.workspace_id` AND `learner_id == actor.user_id` -> else `404 not_found`; workspace `owner`/`admin` never bypass.
- **Idempotent learning commands:** `Idempotency-Key` 1..200 chars -> `422 validation_error` if missing/empty/>200; same key + same digest replays stored JSON; different digest -> `409 idempotency_conflict`; `pg_advisory_xact_lock` serializes concurrent commands per `(workspace_id, user_id)`.
- **Outbox privacy:** `append_event` rejects top-level keys `password`, `token`, `answer`, `notes`, `reflection`, `content`, `prompt` (case-insensitive) with `422 validation_error`.
- **Testing policy:** Project lean-testing is authoritative. Steps labeled "write the failing tests", "verify it fails", or "Expected: FAIL" describe an optional baseline technique, not a mandatory test-first gate. Reuse sufficient existing evidence; justify permanent tests by a named recurring failure. Required security, tenancy, concurrency, protocol, migration and CI checks still run against the final candidate. Do not weaken an existing safeguard.
- **Database safety:** Every downgrade, migration rehearsal and truncate uses the existing `alembic_runner` / guarded test fixtures on `mytutoros_api_test`. Never run a bare destructive Alembic command against the caller's ambient `DATABASE_URL`.
- **Commit safety:** Review staged diff and status before every commit. Stage only task-owned paths and preserve unrelated staged or untracked user work. Use a path-scoped hub commit for Contract 03; workers never edit the hub store, push, merge, tag or deploy.

---

## Review Focus

1. **Answer and instructor-block leakage, with policy-controlled assessment feedback.** Course preview, release/lesson readers, enrollment lesson reads and `content_hash` exclude raw `answer` / `explanation` keys and instructor blocks. Attempt views always exclude raw answer keys and `Attempt.response`; their `feedback.correct` and `feedback.explanation` follow the specific assessment policy in Task 10. Immediate feedback, or completion of the target lesson, permits explanations. Completion of another lesson must not unlock delayed feedback. No HTTP route exposes `get_grading_block`. Tested in Tasks 7, 8 and 10.
2. **Workspace `owner`/`admin` attempting to read or mutate another learner's enrollment, progress, attempts, notes, or upgrade.** Must receive `404 not_found` on every enrollment route, never `200` or `403`. Tested in Task 8 (`test_privacy.py`) and Task 11 (`test_notes.py`).
3. **Two identical `submit_attempt` requests racing concurrently with the same `Idempotency-Key`.** Advisory lock + `learning_commands` must yield identical results, exactly 1 `Attempt` row, and 1 `learning.attempt_submitted.v1` `OutboxEvent` (never 2 attempts or `500`/`409`). Tested in Task 10 (`test_attempts.py::test_concurrent_identical_submissions_create_one_attempt_and_event`).
4. **Atomic draft ops failure mid-batch (e.g., 200-op or multi-op batch failing at index >= 1) and Redis outage on ops limiter.** Failing op must return `422 op_invalid` with `{index, reason}` and leave DB `revision` and `content` unchanged; missing/down Redis on `POST /courses/{id}/ops` must fail closed with `503 service_unavailable`. Tested in Task 5 (`test_ops.py`).
5. **Direct SQL `UPDATE` on immutable tables and 200-char `Idempotency-Key` overflow.** Raw SQL `UPDATE` on `course_releases`, `release_answers`, and `learning_attempts` must raise Postgres trigger errors; a 200-character `Idempotency-Key` on `PUT /enrollments/{id}/progress` and `POST /enrollments/{id}/upgrade` must persist cleanly in both `learning_commands` and `outbox_events`. Tested in Task 2 (`test_migrations_0002.py`), Task 9 (`test_progress.py`), and Task 11 (`test_upgrade.py`).

---

## File structure (`mytutoros-api` additions & modifications)

```text
app/
  core/errors.py                     + "op_invalid": 422 in STATUS_BY_CODE
  core/permissions.py                + "course.create" in _CREATE
  factory.py                         + include courses, releases, learning routers under /api/v1
  models/__init__.py                 + export 10 new models
  models/courses.py                  CourseDraft, CourseRelease, ReleaseAnswer (+ before_update guard)
  models/learning.py                 Enrollment, LessonProgress, Attempt (+ before_update guard), PrivateNote, LearningCommand, LearningActivity
  models/outbox.py                   OutboxEvent
  schemas/blocks.py                  StrictModel, safe_markdown, 16 BLOCK_SCHEMAS, Block, learner_projection, asset_references
  schemas/courses.py                 CourseInput, CoursePatch, DraftOpsInput, 12 DraftOp schemas, DraftView, ReleaseView, AccessibleCourse, DiffView
  schemas/learning.py                EnrollInput, ProgressInput, AttemptInput, NoteInput, UpgradeInput, EnrollmentView, LessonReadView, AttemptView
  services/outbox.py                 append_event, dispatch_events, request_digest
  services/ops.py                    apply_ops, OpError, error constants
  services/courses.py                course CRUD, license policy, validate_course, preview_draft, list_accessible_courses
  services/publishing.py             build_release_snapshot, reader_outline, publish_course, list_releases, release_diff, get_reader_release, get_reader_lesson, get_grading_block
  services/grading.py                grade_response, upgrade_mapping
  services/learning.py               check_owner, _command, enroll, list_enrollments (+ summary), get_enrollment, get_lesson, save_progress, submit_attempt, list_attempts, note, upgrade_preview, upgrade, record_activity
  routers/courses.py                 /courses*, /courses/{id}/ops, /validate, /preview, /publish, /releases, /releases/diff
  routers/releases.py                /releases/{id}, /releases/{id}/lessons/{lesson_id}
  routers/learning.py                /enrollments*
migrations/versions/0002_courses_learning.py
tests/
  fixtures/draft_ops/*.json          copied verbatim from monolith application/tests/fixtures/draft_ops/
  test_migrations_0002.py
  test_block_registry.py
  test_outbox.py
  test_ops.py
  test_courses.py
  test_metadata.py
  test_preview.py
  test_releases.py
  test_reader_projection.py
  test_enrollments.py
  test_privacy.py
  test_progress.py
  test_grading.py
  test_attempts.py
  test_notes.py
  test_upgrade.py
  test_route_auth_sweep.py           extended with new routes + permission matrix checks
  test_current_actor.py              updated expected permissions for course.create
README.md                            + Slice 1 route summary
```

Also in hub (`my-tutor-os`):
```text
docs/contracts/03-be-courses-learning.md   (Task 1)
```

---

### Task 1: Contract document `03-be-courses-learning.md` (hub)

**Files:**
- Create: `C:\Users\LENOVO\Desktop\my-tutor-os\docs\contracts\03-be-courses-learning.md`

**Interfaces:**
- Consumes: `docs/contracts/01-be-foundation.md`, `docs/contracts/02-agent-api.md`, Global Constraints and Decisions 1-15 above.
- Produces: Canonical Slice-1 REST contract for FE (`mytutoros-web`) and Agent (`mytutoros-agent`): routes, status codes, permission matrix, `ETag`/`If-Match` & `Idempotency-Key` rules, view JSON shapes (`workspace_id` naming), added error code (`op_invalid` 422), rate limits, outbox event payloads, and explicitly deferred items.

- [ ] **Step 1: Create `docs/contracts/03-be-courses-learning.md`** with these sections:
  1. **Scope & Bearer/Workspace Rules:** `/api/v1` prefix, Bearer JWT only (`Actor.workspace_id` via `wid` claim; no `X-Tenant-ID`, no cookies, no CSRF), same-workspace-only isolation (`404 not_found` on foreign workspace), assets deferred (`cover_asset_id` / `asset_id` / `captions_asset_id` non-null rejected `422 validation_error`; `asset_required` blocks publish).
  2. **Error Codes & Permission Amendments to Contract 01:** `op_invalid` -> `422` (`details: {index, reason}`); `course.create` added to `creator`, `admin`, `owner`; `learning.write` required on `POST /enrollments` (so `viewer` cannot enroll); `"member"` legacy role dropped in favor of `"learner"`.
  3. **Concurrency, Headers & Limits:** `ETag: "<rev>"`, `If-Match` strict regex `"[1-9][0-9]*"` -> `422 validation_error` on missing/malformed, `412 revision_conflict` (`details: {revision}`) on mismatch; `POST /courses/{id}/ops` limit `120 / 60 s` (`mt:rl:draft-ops:<user_id>`) checked before course auth, Redis outage -> `503 service_unavailable`; `Idempotency-Key` required (`1..200` chars) on enroll/progress/attempt/upgrade (`409 idempotency_conflict` on payload digest mismatch).
  4. **Route Table:** use every named method/path in the exact Slice-1 operation set below, with status codes (`POST /courses` 201, `POST /courses/{id}/ops` 200, `POST /courses/{id}/publish` 201, `POST /enrollments` 201, `POST /enrollments/{id}/attempts` 200), query params, and auth/permission gates. These are 13 course/release operations and 11 enrollment operations, but the named set, not a count, is the safeguard. Explicitly note **no grading HTTP route exists**.
  5. **View Shapes & Cursor Pagination:** exact JSON shapes for `DraftView` (`workspace_id`), `OpsResponse` (`{revision, content}`), `ValidationReport` (`empty_course`, `asset_required`, `empty_lesson`, `listing_not_available`), `ReleaseView` (`workspace_id`), `ReleaseDiff`, `AccessibleCourse` (`enrolled` only), `EnrollmentView`, `EnrollmentSummary` (`?summary=true`), `LessonReadView`, `AttemptView` (omits `response`), `NoteView`, `UpgradePreview`, and base64url UUID cursor (`{"items": [...], "next_cursor": str | null}`).
  6. **Outbox Events:** `course.release_published.v1`, `learning.attempt_submitted.v1`, `learning.progress_updated.v1` (progress and upgrade) with exact `subject_kind`, `idempotency_key` (`String(256)`), and payload keys.
  7. **Deferred Beyond Slice 1:** assets/quarantine/ClamAV, sharing (`course_grants`, `course_invites`, cross-workspace reads), retention (`guard_release`, `instruction_dispositions`), catalog (`public` publishing, `listing_checks_failed`), portability (`.coursepkg` export/import), `/me/streak`, `/recommendations`, `/mastery/topics`, agent proposals (`draft_proposals`, `proposal_stale`), outbox consumers/worker.

The exact Slice-1 operation set, shared by Contract 03 and Task 12:

| Method | Path |
|---|---|
| GET | `/api/v1/courses` |
| POST | `/api/v1/courses` |
| GET | `/api/v1/courses/accessible` |
| GET | `/api/v1/courses/{course_id}` |
| PATCH | `/api/v1/courses/{course_id}` |
| POST | `/api/v1/courses/{course_id}/ops` |
| POST | `/api/v1/courses/{course_id}/validate` |
| GET | `/api/v1/courses/{course_id}/preview` |
| POST | `/api/v1/courses/{course_id}/publish` |
| GET | `/api/v1/courses/{course_id}/releases` |
| GET | `/api/v1/courses/{course_id}/releases/diff` |
| GET | `/api/v1/releases/{release_id}` |
| GET | `/api/v1/releases/{release_id}/lessons/{lesson_id}` |
| POST | `/api/v1/enrollments` |
| GET | `/api/v1/enrollments` |
| GET | `/api/v1/enrollments/{enrollment_id}` |
| GET | `/api/v1/enrollments/{enrollment_id}/lessons/{lesson_id}` |
| PUT | `/api/v1/enrollments/{enrollment_id}/progress` |
| POST | `/api/v1/enrollments/{enrollment_id}/attempts` |
| GET | `/api/v1/enrollments/{enrollment_id}/attempts` |
| GET | `/api/v1/enrollments/{enrollment_id}/notes/{block_id}` |
| PUT | `/api/v1/enrollments/{enrollment_id}/notes/{block_id}` |
| POST | `/api/v1/enrollments/{enrollment_id}/upgrade-preview` |
| POST | `/api/v1/enrollments/{enrollment_id}/upgrade` |

- [ ] **Step 2: Commit in the hub**

```powershell
git -C "C:\Users\LENOVO\Desktop\my-tutor-os" add -- docs/contracts/03-be-courses-learning.md
git -C "C:\Users\LENOVO\Desktop\my-tutor-os" diff --cached -- docs/contracts/03-be-courses-learning.md
git -C "C:\Users\LENOVO\Desktop\my-tutor-os" status --short
git -C "C:\Users\LENOVO\Desktop\my-tutor-os" commit --only -m "docs: add Slice 1 courses and learning contracts (03)" -- docs/contracts/03-be-courses-learning.md
```

---

### Task 2: Models and Alembic migration `0002_courses_learning`

**Files:**
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\models\courses.py`
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\models\learning.py`
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\models\outbox.py`
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\models\__init__.py`
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\migrations\versions\0002_courses_learning.py`
- Test: `C:\Users\LENOVO\Desktop\mytutoros-api\tests\test_migrations_0002.py`

**Interfaces:**
- Consumes: `app/core/db.py::Base`, `app/models/identity.py` (`users.id`, `workspaces.id`), `migrations/versions/0001_foundation.py` (`revision = "0001"`).
- Produces:
  - `CourseDraft`, `CourseRelease`, `ReleaseAnswer` in `app/models/courses.py` (with SQLAlchemy `before_update` listener raising `ValueError("Published release content is immutable")` on `CourseRelease` and `ReleaseAnswer`).
  - `Enrollment`, `LessonProgress`, `Attempt`, `PrivateNote`, `LearningCommand`, `LearningActivity` in `app/models/learning.py` (with SQLAlchemy `before_update` listener raising `ValueError("Learning attempts are immutable")` on `Attempt`).
  - `OutboxEvent` in `app/models/outbox.py` (`idempotency_key: Mapped[str] = mapped_column(String(256))`).
  - Migration `revision: str = "0002"`, `down_revision: str | None = "0001"` with explicit DDL, `sa.Uuid()` + `server_default=text("gen_random_uuid()")`, `DateTime(timezone=True)` + `server_default=func.now()`, explicit `fk_`/`uq_`/`ck_`/`ix_` constraint names, and PostgreSQL triggers `immutable_release` (`BEFORE UPDATE` on `course_releases` and `release_answers`) and `learning_attempt_immutable` (`BEFORE UPDATE` on `learning_attempts`).

- [ ] **Step 1: Verify the branch and add migration/immutability checks (`tests/test_migrations_0002.py`)**

The controller creates `feat/be-courses-learning` from `feat/be-foundation` before dispatch. Verify the current branch and that `351bc61` is an ancestor; do not recreate an existing branch or switch over dirty user work. If not yet created, the controller uses `git -C "C:\Users\LENOVO\Desktop\mytutoros-api" switch -c feat/be-courses-learning feat/be-foundation`.

```python
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.models import CourseDraft, CourseRelease, Enrollment, OutboxEvent, ReleaseAnswer
from app.models.learning import Attempt

pytestmark = pytest.mark.integration


def test_migration_0002_upgrade_downgrade_upgrade(alembic_runner):
    alembic_runner("upgrade", "head")
    alembic_runner("downgrade", "0001")
    alembic_runner("upgrade", "head")


def test_outbox_idempotency_key_allows_256_chars(db):
    assert OutboxEvent.__table__.c.idempotency_key.type.length == 256


def test_published_release_and_answer_reject_direct_sql_update(db, verified_user):
    # Insert workspace/course/release/answer rows, assert UPDATE on course_releases and release_answers raises DBAPIError("Published content is immutable").
    ...


def test_learning_attempt_rejects_orm_and_sql_update(db, verified_user):
    # Insert enrollment + attempt, mutate attempt.score -> ValueError("immutable") on db.flush();
    # execute raw SQL UPDATE learning_attempts SET score=0 -> DBAPIError("Learning attempts are immutable").
    ...
```

- [ ] **Step 2: Run test to verify it fails**

Run: `docker compose up -d --wait; uv run pytest tests/test_migrations_0002.py -v`
Expected: FAIL (`ImportError: cannot import name 'CourseDraft' from 'app.models'`).

- [ ] **Step 3: Implement models (`courses.py`, `learning.py`, `outbox.py`), update `app/models/__init__.py`, and write `migrations/versions/0002_courses_learning.py`**

Key schema requirements (exact column types and constraint names must match between models and `0002_courses_learning.py` so `tests/test_migrations.py::test_models_match_migration` passes with `diff == []`):
- `courses`: `id` Uuid PK (`gen_random_uuid()`), `workspace_id` Uuid FK `workspaces.id` (`fk_courses_workspace_id_workspaces`, index `ix_courses_workspace_id`), `owner_id` Uuid FK `users.id` (`fk_courses_owner_id_users`, index `ix_courses_owner_id`), `revision` Integer `server_default=text("1")` (`ck_courses_revision_positive`: `revision > 0`), `title` String(1000), `description` String(20000) `server_default=text("''")`, `topic` String(60) `server_default=text("''")`, `level` String(20) `server_default=text("'beginner'")` (`ck_courses_level`: `level IN ('beginner','intermediate','advanced')`), `language` String(20) `server_default=text("'en'")`, `visibility` String(20) `server_default=text("'private'")` (`ck_courses_visibility`: `visibility IN ('private','unlisted','public')`), `cover_asset_id` Uuid nullable, `content` JSONB, `imported` Boolean `server_default=false()`, `created_at`/`updated_at` DateTime(timezone=True) `server_default=func.now()`.
- `course_releases`: `id` Uuid PK, `course_id` Uuid FK `courses.id` (`fk_course_releases_course_id_courses`, index `ix_course_releases_course_id`), `workspace_id` Uuid FK `workspaces.id` (`fk_course_releases_workspace_id_workspaces`, index `ix_course_releases_workspace_id`), `owner_id` Uuid FK `users.id` (`fk_course_releases_owner_id_users`), `release_number` Integer (`ck_course_releases_release_number_positive`: `release_number > 0`), `draft_revision` Integer, `content_hash` String(64), `snapshot` JSONB, `published_at` DateTime(timezone=True) `server_default=func.now()`. Unique: `uq_course_releases_course_id_release_number`, `uq_course_releases_course_id_draft_revision`. Trigger `immutable_release` (`BEFORE UPDATE` -> `reject_release_update()` raising `'Published content is immutable'`).
- `release_answers`: `id` Uuid PK, `release_id` Uuid FK `course_releases.id` `ON DELETE CASCADE` (`fk_release_answers_release_id_course_releases`, index `ix_release_answers_release_id`), `lesson_id` Uuid, `block_id` Uuid, `protected_data` JSONB. Unique: `uq_release_answers_release_id_block_id`. Trigger `immutable_release` (`BEFORE UPDATE` -> `reject_release_update()`).
- `enrollments`: `id` Uuid PK, `workspace_id` Uuid FK `workspaces.id` (`ix_enrollments_workspace_id`), `learner_id` Uuid FK `users.id` (`ix_enrollments_learner_id`), `course_id` Uuid FK `courses.id`, `release_id` Uuid FK `course_releases.id`, `status` String(20) `server_default=text("'active'")` (`ck_enrollments_status`: `status IN ('active', 'completed')`), `resume_lesson_id` Uuid nullable, `completed_lesson_ids` JSONB `server_default=text("'[]'::jsonb")`, `progress_percent` Float `server_default=text("0")`, `created_at`/`updated_at` `server_default=func.now()`. Unique: `uq_enrollments_workspace_id_learner_id_release_id`.
- `lesson_progress`: `id` Uuid PK, `enrollment_id` Uuid FK `enrollments.id` `ON DELETE CASCADE`, `release_id` Uuid, `lesson_id` Uuid, `completed_block_ids` JSONB `server_default=text("'[]'::jsonb")`, `practice_state` JSONB `server_default=text("'{}'::jsonb")`, `resume_block_id` Uuid nullable, `created_at`/`updated_at` `server_default=func.now()`. Unique: `uq_lesson_progress_enrollment_id_release_id_lesson_id`.
- `learning_attempts`: `id` Uuid PK, `enrollment_id` Uuid FK `enrollments.id` `ON DELETE CASCADE`, `release_id` Uuid, `lesson_id` Uuid, `block_id` Uuid, `attempt_number` Integer, `response` JSONB, `score` Float, `max_score` Float, `passed` Boolean, `feedback` JSONB, `submitted_at` `server_default=func.now()`. Unique: `uq_learning_attempts_enrollment_release_block_number`. Trigger `learning_attempt_immutable` (`BEFORE UPDATE` -> `reject_learning_attempt_update()` raising `'Learning attempts are immutable'`).
- `learning_notes`: `id` Uuid PK, `enrollment_id` Uuid FK `enrollments.id` `ON DELETE CASCADE`, `release_id` Uuid, `block_id` Uuid, `content` JSONB `server_default=text("'{}'::jsonb")`, `created_at`/`updated_at` `server_default=func.now()`. Unique: `uq_learning_notes_enrollment_id_release_id_block_id`.
- `learning_commands`: `id` Uuid PK, `workspace_id` Uuid FK `workspaces.id`, `actor_id` Uuid FK `users.id`, `operation` String(50), `idempotency_key` String(200), `request_digest` String(64), `result` JSONB, `created_at` `server_default=func.now()`. Unique: `uq_learning_commands_ws_actor_op_key`.
- `learning_activity`: `id` Uuid PK, `workspace_id` Uuid FK `workspaces.id` (`ix_learning_activity_workspace_id`), `learner_id` Uuid FK `users.id`, `enrollment_id` Uuid FK `enrollments.id` `ON DELETE CASCADE`, `kind` String(10) (`ck_learning_activity_kind`: `kind IN ('block', 'attempt')`), `occurred_at` `server_default=func.now()`. Index: `ix_learning_activity_learner_id_occurred_at` (`learner_id`, `occurred_at`).
- `outbox_events`: `id` Uuid PK, `workspace_id` Uuid FK `workspaces.id`, `actor_id` Uuid FK `users.id`, `event_type` String(100), `subject_kind` String(80), `subject_id` Uuid, `idempotency_key` String(256), `request_digest` String(64), `payload` JSONB `server_default=text("'{}'::jsonb")`, `occurred_at` `server_default=func.now()`, `published_at` DateTime(timezone=True) nullable (`ix_outbox_events_published_at`), `attempt_count` Integer `server_default=text("0")`. Unique: `uq_outbox_events_ws_actor_type_key`.
- `downgrade()` drops triggers, functions, and tables in strict reverse dependency order.

- [ ] **Step 4: Run migration and model-parity tests**

Run: `uv run pytest tests/test_migrations.py tests/test_migrations_0002.py -v`
Expected: PASS (`test_models_match_migration` reports `diff == []`, `test_upgrade_downgrade_upgrade` passes, all trigger assertions pass).

- [ ] **Step 5: Commit**

```bash
git -C C:\Users\LENOVO\Desktop\mytutoros-api add -A
git -C C:\Users\LENOVO\Desktop\mytutoros-api commit -m "feat: add courses, learning, and outbox models with migration 0002"
```

---

### Task 3: Content block registry and learner projection

**Files:**
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\schemas\blocks.py`
- Test: `C:\Users\LENOVO\Desktop\mytutoros-api\tests\test_block_registry.py`

**Interfaces:**
- Consumes: Pydantic v2 (`BaseModel`, `ConfigDict`, `Field`, `StrictBool`, `model_validator`), `html.unescape`, `urllib.parse.urlsplit`.
- Produces:
  - `StrictModel(BaseModel)` with `model_config = ConfigDict(extra="forbid")`.
  - `safe_markdown(value: str) -> str`
  - All 16 data schemas: `Heading`, `RichText`, `Callout`, `Divider`, `Quote`, `Image`, `FileEmbed`, `Video`, `Code`, `Diagram`, `SingleChoice`, `MultipleChoice`, `TrueFalse`, `FillBlank`, `Flashcards`, `Reflection` (`Option`, `Card`, `Quiz`, `SingleAnswer`, `MultipleAnswer`, `BooleanAnswer`, `BlankAnswer`).
  - `BLOCK_SCHEMAS: dict[str, type[StrictModel]]` (16 entries).
  - `Presentation`, `CompletionPolicy`, `SourceRef`, `Block`.
  - `validate_block(block: dict) -> dict`
  - `learner_projection(blocks: list[dict]) -> list[dict]` (non-mutating; drops `visibility == "instructor"` blocks; strips `"answer"` and `"explanation"` recursively).
  - `asset_references(blocks: list[dict]) -> Iterator[tuple[UUID, str, str]]` (yields `(UUID(data[field]), block["type"], field)` for `"asset_id"` and `"captions_asset_id"`).

- [ ] **Step 1: Write the failing unit tests (`tests/test_block_registry.py`)**

Port `T\content\test_registry.py` and `T\courses\test_block_registry.py` (no DB required):
- `test_projection_removes_keys_and_instructor_blocks_without_mutation`: verifies `learner_projection` strips `answer`, `explanation`, and `visibility="instructor"` blocks without mutating input.
- `test_unsafe_or_inconsistent_blocks_are_rejected`: `<img onerror>`, `[x](javascript:alert(1))`, remote image `![alt](https://evil.test/a.png)`, HTML-entity obfuscated `&lt;script&gt;` / `javascript&colon;`, Mermaid `click A href`, `video` on `http://127.0.0.1/a`, `quiz.single_choice` missing option ID -> `ValueError`.
- `test_unknown_types_and_extra_keys_fail_closed`: `"html"` block and extra `"script"` key on `heading` -> `ValueError`.
- `test_each_supported_block_validates_author_payload`: all 16 types validate cleanly; `len(BLOCK_SCHEMAS) == 16`.
- `test_completion_policy_answer_requires_quiz_block`: `rich_text` with `completionPolicy={"mode": "answer", "required": True}` raises `ValueError`.

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run pytest tests/test_block_registry.py -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'app.schemas.blocks'`).

- [ ] **Step 3: Implement `app/schemas/blocks.py`**

Port `P\content\registry.py` verbatim into `app/schemas/blocks.py` with exact field bounds from Global Constraints (e.g., `Video` allowlist `{"www.youtube.com", "www.youtube-nocookie.com", "player.vimeo.com"}`, `Diagram` safe-arrow pre-strip, `Image` non-decorative alt check when `asset_id` is set, `Flashcards` 1..1000 unique card IDs, `FillBlank` 1..100 accepted strings).

- [ ] **Step 4: Run tests and lint**

Run: `uv run pytest tests/test_block_registry.py -v && uv run ruff check app/schemas/blocks.py tests/test_block_registry.py`
Expected: PASS (all unit tests pass with zero warnings).

- [ ] **Step 5: Commit**

```bash
git -C C:\Users\LENOVO\Desktop\mytutoros-api add app/schemas/blocks.py tests/test_block_registry.py
git -C C:\Users\LENOVO\Desktop\mytutoros-api commit -m "feat: port content block registry and learner projection"
```

---

### Task 4: Transactional outbox service

**Files:**
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\services\outbox.py`
- Test: `C:\Users\LENOVO\Desktop\mytutoros-api\tests\test_outbox.py`

**Interfaces:**
- Consumes: `app/core/errors.py::ApiError`, `app/core/permissions.py::Actor`, `app/models/outbox.py::OutboxEvent`, `sqlalchemy.dialects.postgresql.insert`.
- Produces:
  - `SENSITIVE_PAYLOAD_KEYS = frozenset({"password", "token", "answer", "notes", "reflection", "content", "prompt"})`
  - `request_digest(value: Any) -> str` (`sha256` of `json.dumps(value, sort_keys=True, separators=(",", ":"), default=str)`).
  - `append_event(session: Session, actor: Actor, *, event_type: str, subject_kind: str, subject_id: UUID, idempotency_key: str, payload: dict[str, Any] | None = None) -> OutboxEvent`
  - `dispatch_events(session: Session, publish: Callable[[str], None], limit: int = 100) -> int`

- [ ] **Step 1: Write the failing tests (`tests/test_outbox.py`)**

Port `T\events\test_outbox.py` (outbox parts, `pytest.mark.integration`):
- `test_append_event_rejects_empty_or_overlong_key`: `""` or `"x" * 257` -> `ApiError` (`code == "validation_error"`, status `422`); `"x" * 256` succeeds.
- `test_append_event_rejects_sensitive_payload_keys`: each key in `{"password", "token", "answer", "notes", "reflection", "content", "prompt"}` (mixed case) -> `422 validation_error`.
- `test_append_event_idempotency_and_conflict`: identical call returns existing row; same `(workspace_id, actor_id, event_type, idempotency_key)` with changed payload raises `ApiError` (`code == "idempotency_conflict"`, status `409`).
- `test_dispatch_events_marks_published_or_leaves_null_on_failure_and_rollback`: failed `publish` increments `attempt_count` and leaves `published_at is None`; successful `publish` sets `published_at`; `session.rollback()` removes uncommitted `OutboxEvent` rows.

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run pytest tests/test_outbox.py -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'app.services.outbox'`).

- [ ] **Step 3: Implement `app/services/outbox.py`**

- Validate `1 <= len(idempotency_key) <= 256` and no top-level payload key (`.lower()`) in `SENSITIVE_PAYLOAD_KEYS`, raising `ApiError("validation_error", ...)`.
- Compute `digest = request_digest([event_type, subject_kind, subject_id, payload])`.
- Execute PostgreSQL `insert(OutboxEvent).values(...).on_conflict_do_nothing(index_elements=["workspace_id", "actor_id", "event_type", "idempotency_key"])`, then select the row; if `event.request_digest != digest`, raise `ApiError("idempotency_conflict", "Outbox idempotency conflict")`.
- `dispatch_events` queries `OutboxEvent.published_at.is_(None)` ordered by `occurred_at` `limit(limit)` with `.with_for_update(skip_locked=True)`, increments `attempt_count += 1`, invokes `publish(str(event.id))`, and sets `published_at = datetime.now(UTC)` on success (leaving `published_at = None` on `Exception`). No FastAPI imports.

- [ ] **Step 4: Run tests**

Run: `uv run pytest tests/test_outbox.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git -C C:\Users\LENOVO\Desktop\mytutoros-api add app/services/outbox.py tests/test_outbox.py
git -C C:\Users\LENOVO\Desktop\mytutoros-api commit -m "feat: add transactional outbox service and poll dispatch helper"
```

---

### Task 5: Course schemas, draft ops engine, and `POST /courses/{id}/ops`

**Files:**
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\core\errors.py:22-41` (`STATUS_BY_CODE`)
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\schemas\courses.py`
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\services\ops.py`
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\services\courses.py` (revision helpers, license policy, `apply_draft_ops`)
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\routers\courses.py` (`POST /courses/{course_id}/ops` first; remaining routes added in Tasks 6-7)
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\factory.py` (include `courses.router` under `/api/v1`)
- Copy fixtures: `C:\Users\LENOVO\Desktop\my-tutor-os\application\tests\fixtures\draft_ops\*.json` + `README.md` -> `C:\Users\LENOVO\Desktop\mytutoros-api\tests\fixtures\draft_ops\`
- Test: `C:\Users\LENOVO\Desktop\mytutoros-api\tests\test_ops.py`

**Interfaces:**
- Consumes: `app/schemas/blocks.py::{StrictModel, Block}`, `app/core/errors.py::ApiError`, `app/core/ratelimit.py::Limiter`, `app/dependencies.py::{CurrentActor, SessionDep}`, `app/models/courses.py::CourseDraft`.
- Produces:
  - `STATUS_BY_CODE["op_invalid"] = 422` in `app/core/errors.py`.
  - `app/schemas/courses.py`: `Level`, `Visibility`, `Topic`, `InstructionMetadata`, `LessonInput`, `ModuleInput`, `CourseLicense`, `AssessmentPolicy`, `CourseInput` (`unique_outline` validator), `CoursePatch`, `MetadataPatch`, `LessonPatch`, 12 op models (`AddModuleOp`..`RemoveBlockOp`), `DraftOp` discriminated union, `DraftOpsInput` (`ops: list[dict[str, Any]]` min 1, max 200), `OpsResponse` (`revision: int`, `content: dict[str, Any]`).
  - `app/services/ops.py`: `NOT_FOUND = "not_found"`, `DUPLICATE_ID = "duplicate_id"`, `INVALID_BLOCK = "invalid_block"`, `INVALID_INDEX = "invalid_index"`, `INVALID_PAYLOAD = "invalid_payload"`; `class OpError(Exception)` (`index: int`, `code: str`); `apply_ops(content: dict[str, Any], ops: list[dict[str, Any]]) -> dict[str, Any]`.
  - `app/services/courses.py`: `parse_revision(value: str | None) -> int`, `check_revision(current: int, expected: int) -> None`, `check_license_policy(value: dict[str, Any], action: str) -> None`, `reject_unconfigured_asset_references(value: dict[str, Any]) -> None`, `apply_draft_ops(session: Session, actor: Actor, course_id: UUID, ops: list[dict[str, Any]], expected_revision: int) -> dict[str, Any]`.
  - `reject_unconfigured_asset_references` checks the complete validated course candidate: non-null `cover_asset_id`, and all block `asset_id` / `captions_asset_id` references through the Task 3 iterator, raise `ApiError("validation_error", "Asset delivery is not configured in this slice")`. Task 6 create/patch and Task 5 ops call this one policy helper before assigning ORM fields, flushing or advancing revision.
  - Route `POST /api/v1/courses/{course_id}/ops`: constant `OPS_PER_MINUTE = 120`, `OPS_WINDOW_S = 60`, rate-limit key `f"draft-ops:{actor.user_id}"` (resulting Redis key `mt:rl:draft-ops:<user_id>`), `Limiter.hit(...)` and `parse_revision(if_match)` execute **before** course lookup/authorization; sets `response.headers["ETag"] = f'"{result["revision"]}"'`.

- [ ] **Step 1: Copy monolith fixtures and write the failing tests (`tests/test_ops.py`)**

Copy all 17 files from `C:\Users\LENOVO\Desktop\my-tutor-os\application\tests\fixtures\draft_ops\` into `C:\Users\LENOVO\Desktop\mytutoros-api\tests\fixtures\draft_ops\`.
Port `T\courses\test_ops.py` (unit fixture tests + integration HTTP tests):
- `test_op_fixture_produces_expected_content`: parametrized over all 15 non-`errors.json` fixtures (`apply_ops(case["input"], case["ops"]) == case["expected"]`).
- `test_error_fixture_reports_index_and_reason`: parametrized over all 19 canonical cases in `errors.json` (`(raised.index, raised.code) == (case["error"]["index"], case["error"]["reason"])`).
- `test_ops_are_atomic_and_leave_the_input_unchanged`: failing op at index 2 leaves input dict unchanged.
- `test_ops_apply_returns_new_revision_and_content`: `POST /api/v1/courses/{id}/ops` -> `200`, `ETag: '"2"'`, `body["revision"] == 2`, DB updated.
- `test_ops_stale_revision_412`: `If-Match: '"7"'` -> `412`, `code == "revision_conflict"`, `details == {"revision": 1}`.
- `test_ops_are_atomic_over_http` (**Review Focus #4**): a 3-op batch failing at index 1 and a 200-op batch failing at index 199 return `422 op_invalid`, `details == {"index": failing_index, "reason": "invalid_block"}`. DB `revision == 1` and `content` remain untouched; later operations do not run.
- `test_ops_reject_unconfigured_assets_atomically`: valid add/patch operations, including nested module/lesson blocks, that produce a non-null `cover_asset_id`, `asset_id` or `captions_asset_id` return `422 validation_error` with the exact asset-delivery detail; persisted content and revision stay unchanged. A malformed operation still returns `op_invalid`, not the asset-policy code. This protects the slice policy at the real mutation entry point; pure fixture `apply_ops` remains a content transformation.
- `test_ops_requires_course_edit`: same-workspace `viewer` (lacks `course.edit`) -> `403 forbidden`; another workspace's `creator`/`owner` -> `404 not_found`; another `creator` in the same org who is not `owner_id` -> `403 forbidden`.
- `test_ops_cap_200`: 201 ops -> `422 validation_error`, DB `revision == 1`.
- `test_ops_requires_a_quoted_positive_if_match`: missing, unquoted `1`, quoted zero `"0"`, and weak `W/"1"` return `422 validation_error`; correctly quoted `"1"` succeeds when the draft revision is 1.
- `test_ops_with_redis_down_is_503` (**Review Focus #4**): `make_app(redis_url="redis://127.0.0.1:1/0")` or `redis` error on `limiter.hit` -> `503 service_unavailable`, DB `revision == 1`. (Note: `current_actor` also checks Redis `is_revoked` first; to specifically exercise `POST /ops` limiter outage after actor auth, monkeypatch `RateLimiter.hit` to raise `ApiError("service_unavailable")` AND test `redis` outage -> `503`.)
- `test_ops_rate_limited_per_user_at_120_per_minute`: 120 ops succeed, 121st -> `429 rate_limited` with `Retry-After`; second user's budget untouched; unauthorized/malformed `If-Match` still consumes budget and answers `422`/`403`.

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run pytest tests/test_ops.py -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'app.schemas.courses'`).

- [ ] **Step 3: Implement `errors.py`, `schemas/courses.py`, `services/ops.py`, `services/courses.py` (ops slice), and `routers/courses.py`**

Key invariants:
- `parse_revision`: `re.fullmatch(r'"[1-9][0-9]*"', value)` else `ApiError("validation_error", "A quoted positive If-Match revision is required")`.
- `check_revision`: mismatch raises `ApiError("revision_conflict", "Draft changed; reload before saving", details={"revision": current})`.
- `apply_ops` in `app/services/ops.py`: deep-copies `content`; for each `(index, raw)` parses via `TypeAdapter(DraftOp).validate_python(raw)` (classifying errors in op's own `block` or nested `lesson.blocks` / `module.lessons[*].blocks` as `INVALID_BLOCK`, else `INVALID_PAYLOAD`), dispatches handler (`_require_fresh` before `_place` so id checks precede index checks), runs `_renumber(working)` (`0..N-1`), runs `_check_draft(index, working)` (`CourseInput.model_validate`), returns `_normal(working)` sorted by position.
- `apply_draft_ops`: loads `CourseDraft` with `SELECT ... FOR UPDATE`, checks `actor.workspace_id == record.workspace_id` (else `404`), `require(actor, "course.edit")` + owner/org-admin check (else `403`), `check_license_policy`, `check_revision`, calls `apply_ops`, catches `OpError` -> `ApiError("op_invalid", "Draft operation is invalid", details={"index": error.index, "reason": error.code})`. Call `reject_unconfigured_asset_references` on the complete validated result **before** assigning content or denormalized columns; only then increment `revision += 1` and update `updated_at = datetime.now(UTC)`. Asset-policy rejection remains `validation_error`, outside the `OpError` translation, with no partial persistence.
- `POST /courses/{course_id}/ops` calls `limiter.hit(f"draft-ops:{actor.user_id}", OPS_PER_MINUTE, OPS_WINDOW_S)` and `expected_revision = parse_revision(if_match)` before calling `service.apply_draft_ops(...)`.

- [ ] **Step 4: Run tests and lint**

Run: `uv run pytest tests/test_ops.py -v && uv run ruff check app/ tests/test_ops.py`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git -C C:\Users\LENOVO\Desktop\mytutoros-api add -A
git -C C:\Users\LENOVO\Desktop\mytutoros-api commit -m "feat: add course authoring schemas, draft ops engine, and ops endpoint"
```

---

### Task 6: Course CRUD, metadata, license policy, validation, preview, and accessible courses

**Files:**
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\core\permissions.py` (add `"course.create"` to `_CREATE`)
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\tests\test_current_actor.py:137-166` (include `"course.create"` in expected creator/admin/owner set)
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\schemas\courses.py` (add `DraftView`, `DraftList`, `ValidationIssue`, `ValidationReport`, `AccessibleCourse`, `AccessibleCourseList`)
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\services\courses.py`
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\routers\courses.py`
- Test: `C:\Users\LENOVO\Desktop\mytutoros-api\tests\test_courses.py`, `tests\test_metadata.py`, `tests\test_preview.py`

**Interfaces:**
- Consumes: `app/core/permissions.py::{Actor, require}`, `app/schemas/blocks.py::{asset_references, learner_projection}`, Task 5 `reject_unconfigured_asset_references(value: dict[str, Any]) -> None`, `app/models/courses.py::{CourseDraft, CourseRelease}`, `app/models/learning.py::Enrollment`, `app/models/identity.py::User`.
- Produces:
  - Permission `"course.create"` in `PERMISSIONS_BY_ROLE["creator" | "admin" | "owner"]`.
  - `app/services/courses.py`:
    - `is_org_admin(actor: Actor, workspace_id: UUID) -> bool` (`actor.workspace_kind == "organization" and actor.workspace_id == workspace_id and actor.role in {"owner", "admin"}`).
    - `authorize_course_action(session: Session, actor: Actor, course_id: UUID, action: str, *, lock: bool = False) -> CourseDraft` (missing or `record.workspace_id != actor.workspace_id` -> `404 not_found`; `require(actor, action)` + `(record.owner_id == actor.user_id or is_org_admin(actor, record.workspace_id))` -> else `403 forbidden`).
    - `draft_view(record: CourseDraft) -> dict[str, Any]` (`{**deepcopy(record.content), "id": str(record.id), "workspace_id": str(record.workspace_id), "revision": record.revision, "imported": record.imported}`).
    - `create_course(session: Session, actor: Actor, payload: dict[str, Any]) -> dict[str, Any]` (requires `"course.create"`, rejects non-null `cover_asset_id` / block `asset_id` / `captions_asset_id` with `422 validation_error`).
    - `list_courses(session: Session, actor: Actor, limit: int = 25, cursor: str | None = None) -> dict[str, Any]` (`require(actor, "course.edit")`; workspace-scoped; non-org-admin filtered to `owner_id == actor.user_id`).
    - `list_accessible_courses(session: Session, actor: Actor, limit: int = 25, cursor: str | None = None) -> dict[str, Any]` (enrolled courses in `actor.workspace_id` only; unverified allowed; returns `{id, title, creator_display_name, module_count, enrolled: True, grant_source: "enrolled", release_id}`).
    - `get_draft(session: Session, actor: Actor, course_id: UUID) -> dict[str, Any]` (`course.edit`).
    - `preview_draft(session: Session, actor: Actor, course_id: UUID, lesson_id: UUID | None = None) -> dict[str, Any]` (`course.edit`; strips instructor blocks + `answer`/`explanation`; unknown `lesson_id` -> `404 not_found`).
    - `update_course(session: Session, actor: Actor, course_id: UUID, payload: dict[str, Any], expected_revision: int) -> dict[str, Any]` (`FOR UPDATE`, `course.edit`, `check_license_policy`, `check_revision`, forbids `"license"` key if `record.imported`, rejects non-null assets `422`, `revision += 1`).
    - `validate_course(session: Session, actor: Actor, course_id: UUID) -> dict[str, Any]` (`course.edit`; returns `{"valid": bool, "issues": [...]}` with issue codes `"empty_course"`, `"asset_required"`, `"empty_lesson"`, `"listing_not_available"` for `visibility == "public"`).
  - Routes on `/api/v1`: `GET /courses`, `POST /courses` (`201` + `ETag`), `GET /courses/accessible`, `GET /courses/{course_id}` (`ETag`), `GET /courses/{course_id}/preview`, `PATCH /courses/{course_id}` (`ETag`), `POST /courses/{course_id}/validate`. Note: register `/courses/accessible` **before** `/courses/{course_id}` so FastAPI does not try to parse `"accessible"` as UUID.

- [ ] **Step 1: Write the failing tests (`tests/test_courses.py`, `tests/test_metadata.py`, `tests/test_preview.py`)**

Port `T\courses\test_metadata.py`, `T\courses\test_preview.py`, `T\courses\test_authoring_defects.py` (non-asset/non-grant cases), and `T\courses\test_accessible.py` (enrolled branch, using `"learner"` instead of `"member"`):
- `test_create_course_requires_course_create_permission`: `viewer` and `learner` receive `403 forbidden`; `creator`, `admin`, `owner` receive `201` + `ETag: '"1"'` + `"workspace_id"` (never `"tenant_id"`).
- `test_org_admin_can_manage_org_course_but_not_personal_and_other_creator_gets_403`: second `creator` in same org gets `403` on `GET`/`PATCH` of peer's course; org `admin` can `GET`/`PATCH`; cross-workspace caller gets `404 not_found`.
- `test_imported_course_license_policy`: patch without `"license"` succeeds; patch with `"license"` or edit when `allow_edit`/`allow_remix` is `False` returns `403 forbidden`.
- `test_assets_rejected_until_assets_slice`: both create and patch reject non-null `cover_asset_id`, `image.asset_id`, `file_embed.asset_id`, `video.asset_id`, or `video.captions_asset_id` with `422 validation_error`; a rejected patch leaves DB content and revision unchanged. `image` / `file_embed` with `asset_id=None` saves in draft (`201`) and produces `asset_required` in `POST /courses/{id}/validate`.
- `test_validate_course_reports_empty_course_empty_lesson_asset_required_and_public_listing`: `visibility="public"` reports `listing_not_available`; empty modules -> `empty_course`; instructor-only lesson -> `empty_lesson`.
- `test_metadata_defaults_and_constraints`: `topic` <=60, `level` enum, `visibility` enum, `language` 1..20, module/lesson `difficulty` and `topics` <=5 (<=40 chars).
- `test_preview_strips_answers_and_instructor_blocks_and_blocks_learners`: full draft and `?lesson_id` modes; unknown `lesson_id` -> `404`; learner gets `403`.
- `test_accessible_courses_lists_enrolled_only_and_allows_unverified_viewer`: returns `401` if anonymous; `200` with enrolled courses in `actor.workspace_id` for unverified user; never leaks other workspace enrollments.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_courses.py tests/test_metadata.py tests/test_preview.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement permission addition, service functions, schemas, and router endpoints**

Ensure `validate_course` checks: (1) `CourseInput` schema validity + non-null asset rejection, (2) `visibility == "public"` -> `listing_not_available`, (3) no lessons -> `empty_course`, (4) `image`/`file_embed` missing `asset_id` -> `asset_required`, (5) `not learner_projection(lesson["blocks"])` -> `empty_lesson`. `create_course` and `update_course` call Task 5's policy helper on the full validated resulting draft before any persistence or revision increment; checking only patch keys is insufficient.

- [ ] **Step 4: Run tests and lint**

Run: `uv run pytest tests/test_current_actor.py tests/test_courses.py tests/test_metadata.py tests/test_preview.py -v && uv run ruff check app/ tests/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git -C C:\Users\LENOVO\Desktop\mytutoros-api add -A
git -C C:\Users\LENOVO\Desktop\mytutoros-api commit -m "feat: add course CRUD, metadata, license policy, validation, and preview"
```

---

### Task 7: Publishing, immutable releases, reader views, diff, and grading-block isolation

**Files:**
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\services\publishing.py`
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\routers\releases.py`
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\schemas\courses.py` (`ReleaseView`, `ReleaseList`, `ReleaseDiffView`)
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\routers\courses.py` (`POST /courses/{course_id}/publish`, `GET /courses/{course_id}/releases`, `GET /courses/{course_id}/releases/diff`)
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\factory.py` (include `releases.router` under `/api/v1`)
- Test: `C:\Users\LENOVO\Desktop\mytutoros-api\tests\test_releases.py`, `tests\test_reader_projection.py`

**Interfaces:**
- Consumes: `app/dependencies.py::{CurrentActor, VerifiedActor, SessionDep}`, `app/services/courses.py::{authorize_course_action, check_license_policy, check_revision, parse_revision, validate_course}`, `app/services/outbox.py::append_event`, `app/schemas/blocks.py::learner_projection`, `app/models/courses.py::{CourseDraft, CourseRelease, ReleaseAnswer}`.
- Produces (`app/services/publishing.py`):
  - `reader_outline(snapshot: dict[str, Any]) -> dict[str, Any]`
  - `build_release_snapshot(value: dict[str, Any]) -> tuple[dict[str, Any], dict[str, dict[str, Any]], str]` (`(snapshot, protected_by_block_id, content_hash)`)
  - `release_view(record: CourseRelease) -> dict[str, Any]` (uses `workspace_id`, `reader_outline(record.snapshot)`, `published_at.isoformat()`)
  - `publish_course(session: Session, actor: Actor, course_id: UUID, expected_revision: int) -> CourseRelease`
  - `list_releases(session: Session, actor: Actor, course_id: UUID, limit: int = 25, cursor: str | None = None) -> dict[str, Any]`
  - `release_diff(session: Session, actor: Actor, course_id: UUID, from_release_id: UUID, to_release_id: UUID) -> dict[str, Any]`
  - `get_reader_release(session: Session, actor: Actor, release_id: UUID) -> dict[str, Any]` (same `workspace_id` + `require(actor, "release.read")`)
  - `get_reader_lesson(session: Session, actor: Actor, release_id: UUID, lesson_id: UUID) -> dict[str, Any]`
  - `get_grading_block(session: Session, actor: Actor, release_id: UUID, lesson_id: UUID, block_id: UUID) -> dict[str, Any]` (**service-only; NO HTTP route**)
- Routes: `POST /api/v1/courses/{course_id}/publish` (`201`, `VerifiedActor`), `GET /api/v1/courses/{course_id}/releases`, `GET /api/v1/courses/{course_id}/releases/diff`, `GET /api/v1/releases/{release_id}`, `GET /api/v1/releases/{release_id}/lessons/{lesson_id}`.

- [ ] **Step 1: Write the failing tests (`tests/test_releases.py`, `tests/test_reader_projection.py`)**

Port `T\courses\test_releases.py`, `T\courses\test_postgres.py` (publish + outbox + diff parts), and `T\security\test_reader_projection.py`:
- `test_release_snapshot_separates_protected_keys_and_hash_is_stable` + `test_reader_hash_is_not_an_answer_fingerprint`: flipping quiz answer produces the exact same `content_hash`.
- `test_publish_requires_verified_actor_and_course_publish_permission`: unverified creator -> `403 email_not_verified`; learner -> `403 forbidden`; imported course without `allow_remix` -> `403 forbidden`.
- `test_publish_is_idempotent_on_revision_and_atomic_with_outbox`: publishing twice at revision 1 returns the same `release.id`, `release_number == 1`, and writes only 1 `OutboxEvent` (`course.release_published.v1`, `idempotency_key == f"publish:{course_id}:1"`); rolling back leaves zero `CourseRelease`, `ReleaseAnswer`, and `OutboxEvent` rows.
- `test_publish_rejects_unpublishable_draft_including_public_and_asset_required`: `422 validation_error` with `details={"issues": [...]}`.
- `test_list_releases_and_diff_reject_cross_course_and_cross_workspace`: cross-course release in `diff` -> `404 not_found`; cross-workspace `GET /releases/{id}` -> `404 not_found`.
- `test_course_router_exposes_no_grading_path` (**Review Focus #1**): walk `app.routes` via `routes_of(app)` and assert `not any("grading" in path or "answer" in path for _, path in routes)`.
- `test_reader_paths_never_leak_answers_explanations_or_instructor_blocks` (**Review Focus #1**): assert `"SECRET-EXPLANATION"`, `'"answer"'`, `'"explanation"'`, and `"INSTRUCTOR-ONLY-BLOCK"` are absent from serialized JSON of `GET /courses/{id}/preview`, `GET /releases/{id}`, and `GET /releases/{id}/lessons/{lesson_id}`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_releases.py tests/test_reader_projection.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement `app/services/publishing.py`, `app/routers/releases.py`, and release routes in `app/routers/courses.py`**

Key invariants:
- `publish_course`: locks `CourseDraft` `FOR UPDATE`, checks `course.publish` + license policy + `check_revision`, checks existing `CourseRelease` on `(course_id, record.revision)` first (idempotent return), calls `validate_course` -> raises `ApiError("validation_error", "Course is not publishable", details={"issues": report["issues"]})` if invalid, computes `(snapshot, protected, digest)` and `number = (max(release_number) or 0) + 1`, writes `CourseRelease` + `ReleaseAnswer` rows, calls `append_event(..., event_type="course.release_published.v1", subject_kind="release", subject_id=release.id, idempotency_key=f"publish:{course_id}:{record.revision}", payload={"course_id": str(course_id), "release_id": str(release.id), "release_number": number})`.
- `get_reader_release`: checks `record.workspace_id == actor.workspace_id` (else `404`), `require(actor, "release.read")`.
- `get_grading_block`: merges `ReleaseAnswer.protected_data` into quiz block for internal services (`grading`, `upgrade`). Never wired into any FastAPI router.

- [ ] **Step 4: Run tests and lint**

Run: `uv run pytest tests/test_releases.py tests/test_reader_projection.py -v && uv run ruff check app/ tests/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git -C C:\Users\LENOVO\Desktop\mytutoros-api add -A
git -C C:\Users\LENOVO\Desktop\mytutoros-api commit -m "feat: add immutable course publishing, releases, diff, and reader views"
```

---

### Task 8: Enrollments, idempotent command engine, lesson read, and summary

**Files:**
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\schemas\learning.py`
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\services\learning.py` (command engine, owner check, enroll, get/list enrollments, summary, lesson read)
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\routers\learning.py`
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\factory.py` (include `learning.router` under `/api/v1`)
- Test: `C:\Users\LENOVO\Desktop\mytutoros-api\tests\test_enrollments.py`, `tests\test_privacy.py`

**Interfaces:**
- Consumes: `app/dependencies.py::{CurrentActor, SessionDep}`, `app/core/permissions.py::{Actor, require}`, `app/services/publishing.py::get_reader_release`, `app/models/learning.py::{Enrollment, LessonProgress, Attempt, LearningCommand, LearningActivity}`, `sqlalchemy.sql.Select`.
- Produces (`app/services/learning.py`):
  - `command_digest(payload: Any) -> str`
  - `check_owner(actor: Actor, enrollment: Enrollment | None) -> None` (`enrollment is None or enrollment.workspace_id != actor.workspace_id or enrollment.learner_id != actor.user_id` -> `ApiError("not_found")`)
  - `_release(session: Session, actor: Actor, release_id: UUID) -> dict[str, Any]`: call `get_reader_release` so the current workspace and `release.read` gate are rechecked. An enrollment is never a source grant.
  - `_lessons(release: dict[str, Any]) -> list[dict[str, Any]]`: flatten the reader release's modules in outline order.
  - `_enrollment(session: Session, actor: Actor, enrollment_id: UUID, *, lock: bool = False) -> Enrollment`: lookup by id, optionally `FOR UPDATE`, apply `check_owner`, then recheck its pinned release with `_release`; missing/foreign learner/workspace returns `404` with no admin bypass.
  - `_lesson(session: Session, actor: Actor, row: Enrollment, lesson_id: UUID) -> dict[str, Any]`: require the caller-owned enrollment and resolve a learner-projected lesson only from the authorized `row.release_id`; unknown lesson returns `404`. It takes no write lock and exposes no grading data.
  - `_progress(session: Session, row: Enrollment, lesson_id: UUID) -> LessonProgress | None`: query exactly `(row.id, row.release_id, lesson_id)`, return `None` for absent progress, never auto-create on read.
  - `_attempts(session: Session, row: Enrollment, block_id: UUID) -> Select[tuple[Attempt]]`: return a query scoped to `row.id`, `row.release_id` and `block_id`; the caller first validates block parentage with `_lesson`. It returns a query, not serialized responses, and takes no additional lock.
  - `_policy(release: dict[str, Any]) -> dict[str, Any]`: return normalized `assessment_policy` with defaults `{"max_attempts": 3, "feedback": "immediate"}`; no access to raw grading blocks.
  - `_command(session: Session, actor: Actor, operation: str, key: str | None, payload: Any, execute: Callable[[], dict[str, Any]]) -> dict[str, Any]` (`1 <= len(key) <= 200` else `422`; `pg_advisory_xact_lock` on `sha256(f"{actor.workspace_id}:{actor.user_id}")[:8]` signed 64-bit; `LearningCommand` lookup -> replay or `409 idempotency_conflict`)
  - Mutation lock order: acquire the learner advisory lock in `_command` before taking the enrollment `FOR UPDATE` inside its `execute` callback. Apply the same order in Tasks 9-11; helpers used for reads do not acquire write locks. Private-note writes without an idempotent command still lock the owned enrollment to keep its pinned release stable.
  - `enrollment_view(row: Enrollment) -> dict[str, Any]`
  - `enroll(session: Session, actor: Actor, release_id: UUID, idempotency_key: str | None) -> dict[str, Any]` (`require(actor, "learning.write")`, `get_reader_release`, deduplicate `(workspace_id, learner_id, release_id)`)
  - `list_enrollments(session: Session, actor: Actor, limit: int = 25, cursor: str | None = None, summary: bool = False) -> dict[str, Any]` (`require(actor, "learning.read")`; re-checks `get_reader_release` per row; appends `_summary` dict when `summary=True`)
  - `get_enrollment(session: Session, actor: Actor, enrollment_id: UUID) -> dict[str, Any]` (`require(actor, "learning.read")`, `check_owner`, re-checks `get_reader_release`)
  - `get_lesson(session: Session, actor: Actor, enrollment_id: UUID, lesson_id: UUID) -> dict[str, Any]` (`require(actor, "learning.read")`, returns `{enrollment_id, release_id, lesson, asset_refs: [], progress, assessment_policy}`).
- Routes: `POST /api/v1/enrollments` (`201`, `Idempotency-Key` optional header param validated inside `_command` -> `422` when missing/empty/>200), `GET /api/v1/enrollments` (`?limit&cursor&summary=false`), `GET /api/v1/enrollments/{enrollment_id}`, `GET /api/v1/enrollments/{enrollment_id}/lessons/{lesson_id}`.

- [ ] **Step 1: Write the failing tests (`tests/test_enrollments.py`, `tests/test_privacy.py`)**

Port `T\learning\test_privacy.py`, `T\learning\test_enrollment_summary.py`, and enrollment/lesson parts of `T\learning\test_persistence.py`:
- `test_workspace_roles_never_bypass_private_learner_ownership` (**Review Focus #2**): unit + HTTP check where workspace `owner` and `admin` call `GET /enrollments/{id}` and `GET /enrollments/{id}/lessons/{lesson_id}` on another learner's enrollment -> `404 not_found`.
- `test_command_digest_is_canonical_but_distinguishes_changed_submissions`: key order invariant; payload change alters digest.
- `test_viewer_cannot_enroll_and_unauthenticated_is_401`: `viewer` (lacks `learning.write`) receives `403 forbidden` on `POST /enrollments`; `learner` receives `201`.
- `test_enroll_is_idempotent_and_rejects_key_conflict_or_missing_key`: missing/empty/201-char `Idempotency-Key` -> `422 validation_error`; duplicate key + same `release_id` returns exact same `EnrollmentView`; duplicate key + different `release_id` -> `409 idempotency_conflict`.
- `test_summary_is_opt_in_and_reports_outline_counts_and_cross_learner_isolation`: plain `GET /enrollments` omits `counts`/`current_lesson_title`; `?summary=true` returns `{current_lesson_id, current_lesson_title, module_title, percent, last_activity_at, counts: {modules, lessons, assessments}}`; other learner sees `items == []`.
- `test_revoked_membership_blocks_existing_enrollment_read`: revoking learner's membership -> `401 unauthenticated` via `CurrentActor`.
- `test_lesson_read_strips_answers_and_instructor_blocks_and_returns_empty_asset_refs` (**Review Focus #1**): verifies `asset_refs == []`, default `assessment_policy == {"max_attempts": 3, "feedback": "immediate"}`, and no `answer`/`explanation`/`instructor` leakage.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_enrollments.py tests/test_privacy.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement `app/schemas/learning.py`, `app/services/learning.py`, and `app/routers/learning.py`**

Ensure `Idempotency-Key` header in router uses `idempotency_key: str | None = Header(default=None, alias="Idempotency-Key")` so missing header reaches `_command` (or Pydantic validation) and consistently returns `422 validation_error`. `asset_refs` is `[]` in Slice 1 (since Task 6 prevents non-null `asset_id`/`captions_asset_id` in courses).

- [ ] **Step 4: Run tests and lint**

Run: `uv run pytest tests/test_enrollments.py tests/test_privacy.py -v && uv run ruff check app/ tests/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git -C C:\Users\LENOVO\Desktop\mytutoros-api add -A
git -C C:\Users\LENOVO\Desktop\mytutoros-api commit -m "feat: add enrollments, idempotent command engine, lesson read, and summary"
```

---

### Task 9: Progress, completion gate, flashcard practice, and learning activity

**Files:**
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\services\learning.py` (`record_activity`, `_recompute`, `save_progress`)
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\routers\learning.py` (`PUT /enrollments/{enrollment_id}/progress`)
- Test: `C:\Users\LENOVO\Desktop\mytutoros-api\tests\test_progress.py`

**Interfaces:**
- Consumes: `app/services/learning.py::{_command, _enrollment, _lesson, _progress, _attempts}`, `app/services/outbox.py::append_event`, `app/models/learning.py::{Attempt, LessonProgress, LearningActivity}`.
- Produces:
  - `record_activity(session: Session, enrollment: Enrollment, kind: Literal["block", "attempt"], occurred_at: datetime | None = None) -> None`
  - `_recompute(session: Session, actor: Actor, row: Enrollment) -> None` (lesson completed iff all blocks with `completionPolicy.required` default `True` are in `completed_block_ids`; `progress_percent = round(100 * len(completed) / len(lessons), 2) if lessons else 0`; `status = "completed" if lessons and len(completed) == len(lessons) else "active"`).
  - `save_progress(session: Session, actor: Actor, enrollment_id: UUID, lesson_id: UUID, update: dict[str, Any], idempotency_key: str | None) -> dict[str, Any]` (`require(actor, "learning.write")`, enrollment `FOR UPDATE`, `learning.progress_updated.v1` outbox event with key `f"progress:{idempotency_key}"`).
- Route: `PUT /api/v1/enrollments/{enrollment_id}/progress` -> `200`.

- [ ] **Step 1: Write the failing tests (`tests/test_progress.py`)**

Port progress, flashcard, and activity tests from `T\learning\test_persistence.py` and `T\learning\test_activity.py` (`record` parts):
- `test_progress_rejects_foreign_blocks_and_requires_passed_attempt_for_answer_mode`: foreign `completed_block_ids` or `resume_block_id` -> `422 validation_error`; newly completing an `answer`-mode quiz block without a passed `Attempt` -> `409 conflict` (`"Answer-required block has no successful attempt"`).
- `test_progress_union_semantics_recompute_percent_and_status`: partial subsequent `PUT /progress` keeps previously completed blocks; completing all required blocks marks lesson complete, sets `progress_percent = 100.0` (rounded to 2 dp), `status = "completed"`, and updates `resume_lesson_id`.
- `test_flashcard_practice_validates_parentage_and_merges_ratings`: non-flashcard block ID, unknown card ID, or rating outside `{"again", "unsure", "confident"}` -> `422 validation_error`; valid ratings merge per card without overwriting other cards.
- `test_activity_writes_one_row_per_newly_completed_block_only`: completing 1 new block inserts 1 `LearningActivity(kind="block")`; re-sending same progress (even with a new `Idempotency-Key`) or updating `practice_state` only inserts 0 new `LearningActivity` rows; `GET /enrollments?summary=true` reflects updated `last_activity_at` and `percent`.
- `test_progress_accepts_200_char_idempotency_key` (**Review Focus #5**): `Idempotency-Key = "k" * 200` on `PUT /enrollments/{id}/progress` returns `200`, writes `learning_commands` (`len == 200`) and `outbox_events` (`idempotency_key == "progress:" + "k" * 200`, length 209).
- `test_workspace_admin_cannot_update_another_learners_progress` (**Review Focus #2**): `PUT /enrollments/{id}/progress` by workspace `owner`/`admin` -> `404 not_found`.

- [ ] **Step 2: Run test to verify it fails**

Run: `uv run pytest tests/test_progress.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement `record_activity`, `_recompute`, `save_progress`, and route**

Validate `practice_state` entries (`<= 1000`, `flash["type"] == "flashcards"`, card IDs subset of block cards, ratings in `{"again", "unsure", "confident"}`), validate `completed_block_ids` and `resume_block_id` belong to pinned lesson, enforce passed-attempt gate on `set(ids) - previously_completed` where mode (`completionPolicy.get("mode", "answer" if type.startswith("quiz.") else "view")`) is `"answer"`, apply union completion, write 1 `LearningActivity(kind="block")` per newly completed block, recompute completion/percent/status, append `learning.progress_updated.v1` with `idempotency_key=f"progress:{idempotency_key}"`.

- [ ] **Step 4: Run tests and lint**

Run: `uv run pytest tests/test_progress.py -v && uv run ruff check app/ tests/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git -C C:\Users\LENOVO\Desktop\mytutoros-api add -A
git -C C:\Users\LENOVO\Desktop\mytutoros-api commit -m "feat: add lesson progress, completion gate, flashcards, and learning activity"
```

---

### Task 10: Objective grading, attempts, immutability, and concurrency

**Files:**
- Create: `C:\Users\LENOVO\Desktop\mytutoros-api\app\services\grading.py` (`grade_response`, plus `upgrade_mapping` used in Task 11)
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\services\learning.py` (`submit_attempt`, `list_attempts`)
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\routers\learning.py` (`POST /enrollments/{enrollment_id}/attempts`, `GET /enrollments/{enrollment_id}/attempts`)
- Test: `C:\Users\LENOVO\Desktop\mytutoros-api\tests\test_grading.py`, `tests\test_attempts.py`

**Interfaces:**
- Consumes: `app/services/publishing.py::get_grading_block`, `app/services/learning.py::{_command, _enrollment, _lesson, _attempts, _policy, record_activity}`, `app/services/outbox.py::append_event`, `app/core/security.py`, `app/models/learning.py::Attempt`.
- Produces:
  - `app/services/grading.py`:
    - `grade_response(block: dict[str, Any], response: dict[str, Any]) -> dict[str, Any]` (returns `{"score": float(passed), "max_score": 1.0, "passed": passed}`).
    - `upgrade_mapping(old_blocks: list[dict[str, Any]], new_blocks: list[dict[str, Any]], mapping: dict[str, str], completed_block_ids: list[str] | set[str]) -> dict[str, Any]`.
  - `app/services/learning.py`:
    - `submit_attempt(session: Session, actor: Actor, enrollment_id: UUID, lesson_id: UUID, block_id: UUID, response: dict[str, Any], idempotency_key: str | None) -> dict[str, Any]` (`require(actor, "learning.write")`, `learning.attempt_submitted.v1` outbox event with `idempotency_key=command_digest(["attempt", idempotency_key])`).
    - `list_attempts(session: Session, actor: Actor, enrollment_id: UUID, lesson_id: UUID, block_id: UUID, limit: int = 25, cursor: str | None = None) -> dict[str, Any]` (`require(actor, "learning.read")`; quiz block required else `404`; never returns `response`).
- Routes: `POST /api/v1/enrollments/{enrollment_id}/attempts` (**`200`**, NOT `201`), `GET /api/v1/enrollments/{enrollment_id}/attempts` (`200`).

- [ ] **Step 1: Write the failing tests (`tests/test_grading.py`, `tests/test_attempts.py`)**

Port `T\learning\test_grading.py` (pure unit) and attempt tests from `T\learning\test_persistence.py` + `T\learning\test_activity.py`:
- `test_objective_grading_is_deterministic`: parametrized over all 4 `quiz.*` types (`single_choice`, `multiple_choice`, `true_false`, `fill_blank`).
- `test_invalid_responses_cannot_coerce_or_inject_keys`: `{"value": "false"}`, `{"value": 0}`, `{"value": False, "answer": True}` -> `422 validation_error`.
- `test_duplicate_or_nonexistent_options_and_overlong_text_rejected`: `"text"` >10,000 -> `422 validation_error`.
- `test_collapse_whitespace_does_not_implicitly_enable_trimming`: `" HTTP "` with `trim=False, collapse_whitespace=True` -> `passed is False`.
- `test_submit_attempt_returns_200_enforces_max_attempts_and_delayed_feedback` (**Review Focus #1**): `POST /attempts` returns `200`; `after_completion` hides `correct` and `explanation` until lesson is completed; after lesson completion `GET /attempts` reveals `{"message": "Correct"|"Incorrect", "correct": bool, "explanation": ...}` and **never** includes `response` or `answer`; exceeding `max_attempts` returns `409 conflict` (`"Assessment attempt limit reached"`).
- Exercise the same feedback case before completion, after completion of a different lesson, and after completion of the target lesson. Immediate feedback may include explanations on submit and list. Replaying the same command after completion returns its originally stored response; `GET /attempts` separately applies the current feedback policy. No state exposes raw `answer` keys or `Attempt.response`.
- `test_duplicate_attempt_does_not_consume_retake_or_duplicate_outbox`: identical replay returns same payload and keeps `count(Attempt) == 1`, `count(LearningActivity) == 1`, `count(OutboxEvent) == 1`; changed `response` with same key -> `409 idempotency_conflict`.
- `test_attempt_and_outbox_rollback_together`: rollback leaves 0 `Attempt` and 0 `OutboxEvent` rows.
- `test_concurrent_identical_submissions_create_one_attempt_and_event` (**Review Focus #3**): `ThreadPoolExecutor(max_workers=2)` + `Barrier(2)` on two real Postgres sessions submitting identical `submit_attempt` concurrently -> `first == second`, `count(Attempt) == 1`, `count(OutboxEvent) == 1`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_grading.py tests/test_attempts.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement `app/services/grading.py`, `submit_attempt` / `list_attempts`, and routes**

Exact feedback copy:
- Immediate or already completed on `submit_attempt`: `{"message": "Correct" if score["passed"] else "Try again", "correct": score["passed"], **({"explanation": expl} if expl else {})}`.
- Delayed (`after_completion` before lesson completion): `{"message": "Response recorded"}`.
- `list_attempts` delayed unlock after completion: `{"message": "Correct" if attempt.passed else "Incorrect", "correct": attempt.passed, **({"explanation": expl} if expl else {})}`.

- [ ] **Step 4: Run tests and lint**

Run: `uv run pytest tests/test_grading.py tests/test_attempts.py -v && uv run ruff check app/ tests/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git -C C:\Users\LENOVO\Desktop\mytutoros-api add -A
git -C C:\Users\LENOVO\Desktop\mytutoros-api commit -m "feat: add deterministic grading, attempts, delayed feedback, and concurrency lock"
```

---

### Task 11: Private notes and release upgrade

**Files:**
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\services\learning.py` (`_find_block`, `note`, `_protected_blocks`, `upgrade_preview`, `upgrade`)
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\routers\learning.py` (`GET/PUT /enrollments/{enrollment_id}/notes/{block_id}`, `POST /enrollments/{enrollment_id}/upgrade-preview`, `POST /enrollments/{enrollment_id}/upgrade`)
- Test: `C:\Users\LENOVO\Desktop\mytutoros-api\tests\test_notes.py`, `tests\test_upgrade.py`

**Interfaces:**
- Consumes: `app/services/grading.py::upgrade_mapping`, `app/services/publishing.py::get_grading_block`, `app/services/learning.py::{_command, _enrollment, _progress, _recompute}`, `app/services/outbox.py::append_event`, `app/models/learning.py::{PrivateNote, Enrollment, LessonProgress}`.
- Produces:
  - `note(session: Session, actor: Actor, enrollment_id: UUID, block_id: UUID, content: dict[str, Any] | None = None) -> dict[str, Any]` (`learning.read` for read, `learning.write` for write; non-empty `reflection` requires `block["type"] == "reflection"` else `422 validation_error`).
  - `upgrade_preview(session: Session, actor: Actor, enrollment_id: UUID, release_id: UUID, mapping: dict[str, str]) -> dict[str, Any]` (`require(actor, "learning.read")`).
  - `upgrade(session: Session, actor: Actor, enrollment_id: UUID, release_id: UUID, mapping: dict[str, str], idempotency_key: str | None) -> dict[str, Any]` (`require(actor, "learning.write")`; appends `learning.progress_updated.v1` with `idempotency_key=f"upgrade:{idempotency_key}"`).
- Routes: `GET /api/v1/enrollments/{enrollment_id}/notes/{block_id}`, `PUT /api/v1/enrollments/{enrollment_id}/notes/{block_id}`, `POST /api/v1/enrollments/{enrollment_id}/upgrade-preview`, `POST /api/v1/enrollments/{enrollment_id}/upgrade`.

- [ ] **Step 1: Write the failing tests (`tests/test_notes.py`, `tests/test_upgrade.py`)**

Port note & upgrade tests from `T\learning\test_persistence.py` and `T\learning\test_grading.py`:
- `test_notes_defaults_and_reflection_block_enforcement`: default GET returns `{"text": "", "reflection": "", "bookmarked": False, "updated_at": None}`; writing non-empty `reflection` on `rich_text` block -> `422 validation_error`; writing on `reflection` block -> `200`.
- `test_notes_are_private_even_from_course_owner_and_org_admin` (**Review Focus #2**): `GET`/`PUT /notes/{block_id}` by course creator or org `owner`/`admin` -> `404 not_found`.
- `test_upgrade_rejects_backward_or_foreign_course_release_and_colliding_mapping`: older/same `release_number` or different `course_id` -> `422 validation_error` (`"Upgrade requires a newer release of the same course"`); non-injective or foreign block IDs in `mapping` -> `422 validation_error`.
- `test_explicit_upgrade_resets_changed_assessment_and_keeps_old_attempt`: changing quiz `answer` (even when prompt is identical) puts block in `reset_block_ids`, drops `progress_percent` to `0`, keeps old `Attempt` and `PrivateNote` rows on old `release_id`, and `GET /attempts` on upgraded enrollment returns `[]`.
- `test_equivalent_upgrade_carries_completion_without_copying_scores`: matching `(type, schemaVersion, data, completionPolicy)` carries completion (`progress_percent == 100.0`) without copying `Attempt` rows.
- `test_upgrade_refuses_already_enrolled_target_release_with_409`: `409 conflict` (`"Target release already enrolled"`).
- `test_upgrade_accepts_200_char_idempotency_key` (**Review Focus #5**): `Idempotency-Key = "u" * 200` on `POST /enrollments/{id}/upgrade` returns `200` and persists `outbox_events.idempotency_key == "upgrade:" + "u" * 200`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_notes.py tests/test_upgrade.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement `note`, `upgrade_preview`, `upgrade`, and routes**

One-line test justification note (for `upgrade`): preserves learner completion across non-breaking course revisions while forcing re-assessment whenever protected answer keys or completion rules change. Ensure `upgrade` runs `_recompute` after writing carried `LessonProgress` rows and resets `row.resume_lesson_id = None`.

- [ ] **Step 4: Run tests and lint**

Run: `uv run pytest tests/test_notes.py tests/test_upgrade.py -v && uv run ruff check app/ tests/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git -C C:\Users\LENOVO\Desktop\mytutoros-api add -A
git -C C:\Users\LENOVO\Desktop\mytutoros-api commit -m "feat: add private learner notes and release upgrade"
```

---

### Task 12: Route-auth sweep, permission matrix verification, README, and final gate

**Files:**
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\tests\test_route_auth_sweep.py` (assert all new `/api/v1/courses*`, `/releases*`, `/enrollments*` routes are covered in `protected` and return `401`; add role permission matrix tests across `viewer`, `learner`, `creator`, `admin`, `owner`)
- Modify: `C:\Users\LENOVO\Desktop\mytutoros-api\README.md` (document Slice 1 routes and `0002` migration)
- Verify: `C:\Users\LENOVO\Desktop\mytutoros-api\app\openapi.py` exports the exact Slice-1 method/path set from Task 1 cleanly.

**Interfaces:**
- Consumes: entire `mytutoros-api` app, `tests/test_route_auth_sweep.py::routes_of`, `tests/test_route_auth_sweep.py::documented_operations`.
- Produces: complete green CI-equivalent verification on `feat/be-courses-learning`.

- [ ] **Step 1: Extend `tests/test_route_auth_sweep.py` using the exact operation set**

Add assertions to `tests/test_route_auth_sweep.py`:
- Define `SLICE1_OPERATIONS` from Task 1's exact method/path table. The real routes under `/api/v1/courses`, `/api/v1/releases` and `/api/v1/enrollments` must equal that set, including hidden routes. Assert `SLICE1_OPERATIONS <= protected`, `SLICE1_OPERATIONS.isdisjoint(PUBLIC_ROUTES)`, and the exported documented Slice-1 operations equal that same set. Exercise each named operation anonymously and require `401`; keep the existing broader auth sweep unchanged. Do not substitute a route-count threshold.
- Add `@pytest.mark.security` `test_role_permission_matrix_on_courses_and_learning`: verify `viewer` gets `403` on `POST /courses` and `POST /enrollments` while reading `GET /courses/accessible` (`200`) and `GET /releases/{id}` (`200`); `learner` gets `403` on `POST /courses` and `201` on `POST /enrollments`; `creator` gets `201` on `POST /courses` and `403` on peer creator's course in an organization workspace; `admin`/`owner` gets `200` on org peer's course and `404` on peer learner's enrollment.

- [ ] **Step 2: Update `README.md`** with the Slice 1 courses & learning route summary and note that `0002_courses_learning` adds the courses, releases, learning, and outbox tables.

- [ ] **Step 3: Run full CI-parity verification suite (sequentially against Compose)**

Run:
```powershell
docker compose up -d --wait
uv run ruff check .
uv run ruff format --check .
uv run pytest -W error -m "not live"
uv run python -m app.openapi > NUL
uv run pytest -W error tests/test_migrations_0002.py::test_migration_0002_upgrade_downgrade_upgrade -v
```
Expected:
- `ruff check .`: 0 errors.
- `ruff format --check .`: 0 files need formatting.
- `pytest -W error -m "not live"`: all existing and admitted Plan 2 tests PASS with zero warnings; there is no test-count target.
- `python -m app.openapi`: exits 0; JSON contains `/api/v1/courses`, `/api/v1/releases/{release_id}`, `/api/v1/enrollments`, and contains zero `/grading` paths.
- The named migration rehearsal exits 0 and runs `alembic_runner("upgrade", "head")`, `("downgrade", "0001")`, then `("upgrade", "head")` only on guarded `mytutoros_api_test`. No ambient production/developer database is touched.

- [ ] **Step 4: Commit**

```bash
git -C C:\Users\LENOVO\Desktop\mytutoros-api add -A
git -C C:\Users\LENOVO\Desktop\mytutoros-api commit -m "test: extend auth sweep, permission matrix, and docs for Slice 1"
```

---

## Verification gates

| Gate | Owning Task(s) | Command / Check |
|---|---|---|
| Contract & scope frozen | Task 1 | Hub file `docs/contracts/03-be-courses-learning.md` committed |
| Schema & immutability triggers | Task 2, Task 12 | `uv run pytest tests/test_migrations.py tests/test_migrations_0002.py -v` (`compare_metadata` diff `== []`, SQL `UPDATE` rejected) |
| Block safety & projection unit | Task 3 | `uv run pytest tests/test_block_registry.py -v` (16 types, XSS/Mermaid/URL guards, non-mutation) |
| Outbox atomicity & privacy guard | Task 4 | `uv run pytest tests/test_outbox.py -v` |
| Draft ops fixture parity & rate limit | Task 5 | `uv run pytest tests/test_ops.py -v` (15 op fixtures + 19 canonical error cases + 120/min + 503) |
| Course CRUD, license, preview, validation | Task 6 | `uv run pytest tests/test_courses.py tests/test_metadata.py tests/test_preview.py -v` |
| Publish, reader projection, no grading HTTP route | Task 7 | `uv run pytest tests/test_releases.py tests/test_reader_projection.py -v` |
| Enrollments, idempotency, privacy, grading, progress, notes, upgrade | Tasks 8-11 | `uv run pytest tests/test_enrollments.py tests/test_privacy.py tests/test_progress.py tests/test_grading.py tests/test_attempts.py tests/test_notes.py tests/test_upgrade.py -v` |
| Whole-branch CI parity | Task 12 | `uv run ruff check . && uv run ruff format --check . && uv run pytest -W error -m "not live"` |

---

## Self-Review

1. **Spec coverage:** Spec sections 7 (sync stack, `Annotated` deps, `StrictModel`, Problem Details), 8.1-8.3 (Bearer JWT, `wid` workspace scope, `/api/v1` paths, `If-Match` & `Idempotency-Key`), 11.2 (query scoping, miss -> `404`), 16 phase P3 (courses and learning slice), and Contract 02 sections 8-9 (service functions free of FastAPI imports for future MCP reuse) all map to Tasks 1-12. Deferred items (assets, sharing, retention, catalog, portability, `/me/streak`, `/recommendations`, `/mastery/topics`, proposals, consumers) are explicitly named and bounded.
2. **Step scan:** Every step specifies exact file paths, function/class signatures, pinned constants, test names, assertions, and verification commands. No "TBD" or placeholder steps remain.
3. **Type consistency:** `Actor.workspace_id` / `workspace_kind`, `CourseDraft`, `CourseRelease`, `ReleaseAnswer`, `Enrollment`, `LessonProgress`, `Attempt`, `PrivateNote`, `LearningCommand`, `LearningActivity`, `OutboxEvent`, `ApiError`, `OpError`, `apply_ops`, `grade_response`, `upgrade_mapping`, `append_event`, `dispatch_events`, `get_grading_block`, and `learner_projection` use identical names and signatures across all 12 tasks.
4. **Review Focus check:** All 5 Review Focus items map directly to named tests: (1) `test_reader_paths_never_leak_answers_explanations_or_instructor_blocks` & `test_course_router_exposes_no_grading_path` in Task 7 + `test_submit_attempt_returns_200_...` in Task 10; (2) `test_workspace_roles_never_bypass_private_learner_ownership` in Task 8 + `test_notes_are_private_...` in Task 11; (3) `test_concurrent_identical_submissions_create_one_attempt_and_event` in Task 10; (4) `test_ops_are_atomic_over_http` & `test_ops_with_redis_down_is_503` in Task 5; (5) `test_published_release_and_answer_reject_direct_sql_update` & `test_learning_attempt_rejects_orm_and_sql_update` in Task 2 + 200-char `Idempotency-Key` tests in Tasks 9 and 11.
5. **Proportion:** Concise signatures, pinned values, and test assertions without dumping implementation bodies.

---

## Contract 01 amendments recorded with this plan

The controller applies these documented Slice-1 amendments in the same scoped hub commit as this corrected plan. They describe Plan 2 behavior, not already-implemented Plan 1 behavior. Task 1 creates and commits only Contract 03; its worker does not amend Contract 01 or stage unrelated hub work.

1. **`docs/contracts/01-be-foundation.md` — Section 1.4 / Permissions (`app/core/permissions.py`):**
   - *Problem:* Contract 01 does not list `course.create`, and monolith `POST /courses` checked raw role names (`{"creator", "owner", "admin"}`).
   - *Recommended wording:* Add `"course.create"` to the `creator`, `admin`, and `owner` permission sets in the role-permissions map; `POST /api/v1/courses` requires `require(actor, "course.create")`.
2. **`docs/contracts/01-be-foundation.md` — Section 3.2 (`Code to status` table):**
   - *Problem:* `op_invalid` is not listed in the `STATUS_BY_CODE` table (would default to `400` instead of `422`).
   - *Recommended wording:* Add row `| op_invalid | 422 | POST /api/v1/courses/{id}/ops when a draft operation fails (includes details.index and details.reason) |`.
3. **`docs/contracts/01-be-foundation.md` — Section 4 / New Contract `03-be-courses-learning.md`:**
   - *Problem:* Contract 01 covers only auth, workspaces, internal, and health routes.
   - *Recommended wording:* Cross-link `docs/contracts/03-be-courses-learning.md` from Contract 01's scope section as the authoritative Slice-1 REST and outbox contract.
4. **`docs/contracts/01-be-foundation.md` — Section 4 / Permission Matrix (`viewer` on `POST /enrollments`):**
   - *Problem:* Monolith `enroll` checked only `release.read`, whereas `PERMISSIONS_BY_ROLE["viewer"]` lacks `learning.write`.
   - *Recommended wording:* Specify that `POST /api/v1/enrollments` requires `learning.write` in addition to `release.read`, so `viewer` cannot enroll.
5. **Entity workspace field naming (`workspace_id` vs monolith `tenant_id`) and `visibility="public"`:**
   - *Problem:* Monolith JSON bodies returned `tenant_id` and permitted publishing `visibility="public"` without a catalog check until reader time.
   - *Recommended wording:* Record in Contract 03 (and FE alignment notes) that all BE domain payloads expose `workspace_id`, `outbox_events.idempotency_key` is `String(256)`, and `validate_course` emits `listing_not_available` for `visibility="public"` until the catalog slice lands.

---

## CTO rulings resolved before execution

1. Add distinct `course.create` to creator/admin/owner and update the permission-map contract/check; do not replace it with `course.edit`.
2. Expose `workspace_id` in all domain JSON. Do not carry forward `tenant_id`.
3. Accept `public` in draft schema/DB checks, emit `listing_not_available` on validation, and block publication while catalog is deferred.
4. Keep `imported: bool` in the model and draft view, default `False` on create, so license restrictions retain their source behavior.
5. Strip padding from all emitted cursors and accept/re-pad padded or unpadded input through one shared cursor helper.
6. Reject unavailable non-null assets with `422 validation_error` on create, patch and ops, atomically through the shared policy helper. Malformed ops remain `422 op_invalid`.
7. Return `asset_refs: []` from lesson reads until asset delivery is implemented.
8. Populate `learning_activity` now; defer `/me/streak` until the Planner time-zone contract is available.
9. Add only `op_invalid: 422` in this slice. Defer `proposal_stale` and `listing_checks_failed` to their producing slices.

The plan's own SDD ledger records the migration-safety, feedback-policy, asset-policy, helper-interface, exact-route-set, scoped-commit and testing-policy preflight rulings, plus the corrected valid `If-Match` example and batch failure indices.

---

## Execution Handoff

The owner has selected subagent-driven execution and instructed the CTO to continue without task-by-task check-ins. Use a fresh implementer and separated task reviewer for each scoped task, followed by one whole-branch review. Commit this corrected plan and the recorded Contract 01 amendments, create/verify the BE feature branch, then begin Task 1. Stop only for an irreversible/destructive operation, security-sensitive action, outside-worktree side effect needing approval, or a plan with no grounded path forward.
