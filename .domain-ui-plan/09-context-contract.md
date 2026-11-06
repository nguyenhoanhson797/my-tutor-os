# 09 — Context contract (target)

Status: proposed · **blocked-on-compiler**
Date: 2026-11-05
Owner: UI architecture + platform backend
Consumer: the shell (mode switcher, rail, capabilities, labels)

## Why

The shell needs to know, as the actor: which modes exist, which sections are readable, which capabilities are available, which facts are explicitly unsupported, and which labels to use. Today:

- `GET /auth/session` returns user, active tenant, memberships with roles, and a CSRF token. It does **not** return effective capabilities (only the operator permission set).
- The client would have to map `role → permission → control`, duplicating server policy.
- There is no single read for agent availability, commerce, or unsupported features.

**Rule:** the client never derives a capability from a role name. The server compiles it.

## Endpoint

```http
GET /api/v1/ui/context
Authorization: session cookie
X-Tenant-ID: <optional; honored only with an unrevoked membership>
If-None-Match: <etag>
```

Response `200`:

```json
{
  "schema_version": 1,
  "as_of": "2026-11-05T09:30:00Z",
  "etag": "ctx-7f3a…",
  "ttl_seconds": 60,
  "actor": {
    "user_id": "…",
    "display_name": "Alex Carter",
    "email_verified": true,
    "is_operator": false
  },
  "tenant": {
    "id": "…",
    "kind": "personal",
    "name": "Alex Carter",
    "role": "learner"
  },
  "memberships": [
    { "tenant_id": "…", "name": "Alex Carter", "kind": "personal", "role": "learner" },
    { "tenant_id": "…", "name": "Northwind", "kind": "organization", "role": "learner" }
  ],
  "capabilities": {
    "learn": true,
    "create": false,
    "discover": true,
    "operate": false,
    "agent": {
      "available": true,
      "reason": null,
      "states": ["ready", "working", "needs_review", "failed"]
    },
    "organization": {
      "library": false,
      "assignments": false,
      "report": false,
      "manage": false
    },
    "catalog": {
      "preview": true,
      "review": "per_listing",
      "report": true
    },
    "commerce_available": false
  },
  "modes": [
    {
      "key": "learn",
      "label": "Learn",
      "sections": [
        { "key": "today", "label": "Today", "href": "/learn/today", "population": "today" },
        { "key": "courses", "label": "My Courses", "href": "/learn/courses", "population": "my_enrollments" },
        { "key": "paths", "label": "Paths", "href": "/learn/paths", "population": "my_paths" },
        { "key": "planner", "label": "Planner", "href": "/learn/planner", "population": "my_plan" },
        { "key": "progress", "label": "Progress", "href": "/learn/progress", "population": "my_enrollments" }
      ]
    },
    {
      "key": "discover",
      "label": "Discover",
      "sections": [
        { "key": "explore", "label": "Explore", "href": "/discover", "population": "approved_listings" }
      ]
    }
  ],
  "labels": {
    "course": { "one": "Course", "other": "Courses" },
    "module": { "one": "Module", "other": "Modules" },
    "lesson": { "one": "Lesson", "other": "Lessons" },
    "path": { "one": "Path", "other": "Paths" },
    "plan": { "one": "Plan", "other": "Plans" },
    "listing": { "one": "Listing", "other": "Listings" }
  },
  "unsupported": [
    { "key": "commerce", "reason": "not_implemented" },
    { "key": "roster", "reason": "not_implemented" },
    { "key": "bulk_assign", "reason": "not_implemented" },
    { "key": "forced_upgrade", "reason": "not_implemented" },
    { "key": "course_review_state", "reason": "not_compiled" },
    { "key": "per_preset_completion", "reason": "not_compiled" },
    { "key": "anonymous_preview", "reason": "not_compiled" },
    { "key": "notification_preferences", "reason": "not_implemented" }
  ]
}
```

## Semantics

| Field | Rule |
|---|---|
| `actor` | The authenticated user. No private learner records, notes, answers, or memory content. |
| `tenant` | The **active** tenant after `X-Tenant-ID` validation. A header without membership is ignored and returns the session tenant. |
| `memberships` | Only unrevoked memberships. Used by the workspace switcher; not a permission source. |
| `capabilities` | Compiled from `role_permissions` **and** resource policy. `create.publish` appears only when the actor is a creator and `email_verified` is true; otherwise it is `false`. |
| `capabilities.agent` | `available` is the same readiness as `/agent/status`; `reason` is one of `disabled`, `not_configured`, `invalid_configuration`, `runtime_not_ready`, `probe_pending`, `probe_failed`. |
| `capabilities.catalog.review` | `per_listing`: the UI must check enrollment for the specific listing; the context does not grant a global review right. |
| `modes` | Only modes with ≥1 readable section. An empty mode is omitted, never rendered disabled. |
| `sections` | The actor's view list. Labels are compiled; the UI must not pluralize or rename. |
| `labels` | Singular/plural for every entity the profile may name. No string concatenation. |
| `unsupported` | Explicit negative facts. The UI uses this to assert absence in tests; it must not infer absence from a missing field alone. |
| `as_of` / `ttl_seconds` | Freshness. The client may cache for `ttl_seconds`; after that, revalidate with `If-None-Match`. |
| `etag` | Stable for the same actor + tenant + capability set. |

## Failure behavior

| Case | Response | UI |
|---|---|---|
| No session | `401 auth_required` | Sign-in route; no shell |
| Disabled user | `401` or `403 account_disabled` | Sign-in error with support path |
| Unknown tenant header | Ignore header; return session tenant | Workspace switcher shows only valid memberships |
| Maintenance | `503 maintenance` | Typed error; no partial shell |
| Rate limited | `429` with `Retry-After` | Retry state; keep the current route |
| Stale/failed context | `5xx` or timeout | Shell error with retry; never guess a mode |
| Context changed mid-session | New `etag`; the client re-fetches | If a mode disappears, redirect to the nearest readable mode |

**Fail closed:** if the context cannot be read, do not render a cached nav that may grant access. Render a shell-level error with retry. A stale `etag` may be used only for display (labels), never for authorization.

## Server implementation notes

- Compose from `ActorContext`, `role_permissions(role)`, `agent.policy`, and the unsupported registry.
- Do not query learner content; this is a small, cacheable read.
- Cache per `(user_id, tenant_id, capability_hash)`; invalidate on membership change, role change, email verification, and agent readiness change.
- Budget: p95 ≤ 150 ms server-side, ≤ 1 DB round trip beyond session/membership. Return `304` on `If-None-Match`.
- Never include protected answers, notes, memory text, or other learners' data.

## Interim adapter (if S0 slips)

A server-side adapter (Next route or BFF) may implement the same JSON from `/auth/session` + `/workspaces` + `/agent/status` + a **server-owned** capability table. The client still consumes one contract and never maps roles. This is acceptable only if:

1. the capability table lives on the server and is tested against `role_permissions`;
2. the adapter returns the same `unsupported` list;
3. the client has no fallback role→capability map;
4. the adapter is deleted when `ui/context` ships.

A client-side adapter is **not** acceptable.

## Acceptance tests

| Test | Pass condition |
|---|---|
| Actor scope | Learner context has no `create`; creator context has `create`; operator has `operate`; non-operator lacks it |
| Tenant switch | Changing the active tenant changes `tenant`, `sections`, and organization capabilities in one read |
| Agent off | `agent.available=false` with a reason; no agent section |
| Commerce | `commerce_available=false` and `unsupported` contains `commerce` |
| Labels | Singular/plural present for every entity; no client pluralization |
| Privacy | No answers, notes, memory text, or other learners' data in the payload |
| Freshness | `304` on matching `etag`; re-fetch after membership/role/verification change |
| Failure | 5xx renders a shell error, not a guessed nav |
| Budget | p95 ≤ 150 ms; ≤ 2 requests on first shell render |

## What this unlocks

- S0 can render the correct modes and rail for every role without client branching.
- Absence tests can assert against `unsupported` instead of inspecting screenshots.
- A role change, tenant switch, or agent outage changes one read, not nine.
