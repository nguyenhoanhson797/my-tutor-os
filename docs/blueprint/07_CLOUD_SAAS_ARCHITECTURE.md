# Cloud SaaS Architecture

## 1. Recommended architecture

Start with a modular monolith, not microservices. Preserve the upstream Next.js + FastAPI direction initially, while introducing clear internal domain boundaries and managed infrastructure.

```text
Web Client (Next.js)
  ├── Learn UI / Reader
  ├── Create UI / Editor
  ├── Discover / Marketplace
  └── Agent UI
        │
API / Application Layer (FastAPI)
  ├── Identity & Tenant
  ├── Course & Content
  ├── Learning & Assessment
  ├── Planner & Mastery
  ├── Marketplace & Sharing
  ├── Agent Gateway
  └── Admin / Billing
        │
PostgreSQL ─ Object Storage ─ Queue/Cache ─ LLM Gateway
                         │
                   Background Workers
```

See `docs/reference/diagrams/system-context.mmd` and `docs/reference/diagrams/tenant-data-boundaries.mmd`.

## 2. Suggested infrastructure components

| Capability | Starting choice | Rationale / note |
|---|---|---|
| Web | Next.js (continue upstream) | Reuse existing frontend ecosystem |
| API | FastAPI (continue upstream) | Reuse Python services and agent tooling |
| Relational DB | PostgreSQL | Transactions, indexing, JSONB for selected flexible payloads, strong integrity |
| Object storage | S3-compatible | Assets, uploads, exports, generated media |
| Cache/queue | Redis-compatible queue initially | Simple background jobs; keep abstraction and idempotency |
| Workers | Python worker process | Parsing, content generation, reminders, event processing |
| Vector search | pgvector or dedicated provider when needed | Derived retrieval index, not source of truth |
| Auth | Managed auth or hardened first-party auth | Evaluate email/OAuth, org roles, session security, account lifecycle |
| CDN | Managed CDN/object delivery | Cache public immutable course assets; authorize private assets |
| Observability | Structured logs + metrics + traces + error tracker | Correlation across API, queue, agent, model provider |

These are starting recommendations, not a mandate to select specific vendors. Choose based on deployment geography, privacy, cost, operational skill, and service guarantees.

## 3. Tenant model

Support two top-level scopes:
- Personal account space.
- Organization workspace with memberships and roles.

Every tenant-owned record has an explicit `tenant_id` or is reachable only through a parent with explicit tenant ownership. Authorization should check tenant membership and object-level grant on every request.

Possible first implementation:
- Shared PostgreSQL database with tenant IDs.
- Composite unique keys and foreign keys that include tenant ID where practical.
- PostgreSQL Row-Level Security as defense in depth if the team can operate it correctly.
- Service layer checks regardless of RLS.
- Separate object storage prefixes/buckets and signed URL authorization.

Do not treat a UUID as an authorization mechanism. IDs can be guessed, leaked, or passed across tools.

## 4. Storage boundaries

### PostgreSQL
Canonical records: accounts, tenants, course identities, course releases, blocks, enrollments, progress, attempts, goals, schedule, memory metadata, agent jobs, permissions, billing metadata, audit events.

### Object storage
Files: source material, image/video/audio assets, course exports, generated artifacts. Store object metadata, owner, tenant, checksum, size, MIME, scan status, and authorization scope in DB.

### Queue/workers
Long-running and scheduled actions: source parsing, embeddings, content generation, reminders, report generation, agent planning. Use idempotency keys, retries with backoff, dead-letter state, cancellation, and per-tenant concurrency/quotas.

### Vector index
Only derived chunk/embedding metadata with a pointer back to an authorized source record. Retrieval must re-check authorization before returning source content.

## 5. Request flows

### Lesson open
1. Authenticate session.
2. Resolve active tenant/workspace.
3. Authorize enrollment or content access.
4. Load immutable release/lesson content.
5. Return blocks and authorized asset references.
6. Renderer paints the lesson. No LLM request.

### Progress write
1. Verify actor owns learner record and enrollment.
2. Validate block ID belongs to enrolled release.
3. Write idempotent progress event.
4. Update derived completion counters.
5. Enqueue meaningful learning event for mastery/planner processing.

### Agent request
1. Authenticate and authorize.
2. Resolve the current lesson/course and learner scope.
3. Build minimal context package using allowed records.
4. Check budget, rate limit, and task type.
5. Execute model/tool task via gateway.
6. Validate structured output.
7. Save output/provenance and propose changes.
8. Require user confirmation for protected changes.

## 6. Cloud onboarding

Goal: a non-technical user can register and start learning without installing Python, Node, Docker, configuring a vector DB, or entering an API key.

Recommended setup:
- Provide a default platform-managed model tier for common agent tasks.
- Explain AI usage and quotas before expensive generation.
- Advanced users can optionally connect their own provider key; never require this for basic course consumption.
- Separate “learning works” from “AI provider configured”: content should work even when no model is connected.
- Organization onboarding uses invite links/domain verification and explicit workspace selection.

## 7. Reliability / operations

- Daily automated DB backups, point-in-time recovery where affordable, and periodic restore drills.
- Object storage versioning/retention policy for important assets and course exports.
- Worker queue health, stuck-task detection, retries, cancellation.
- Provider health and fallback policy; no infinite retry on rate-limit or invalid credentials.
- Per-user/tenant cost and usage caps.
- Audit log for course publication, access changes, memory deletion, and admin actions.
- Staged migrations and rollback plan.
- Feature flags for major domain changes.

## 8. Scaling later

Extract services only when an independent scaling or ownership need is evidenced:
- Media processing.
- Agent/job orchestration.
- Marketplace/search.
- Notification delivery.

Keep domain contracts and event schemas stable before extraction.
