# Master Product & Engineering Plan

## Executive recommendation

Fork DeepTutor, preserve its agent/tutoring strengths, and evolve it into a **course-native SaaS**. Keep the initial architecture as a modular monolith with explicit domain boundaries. Do not split into microservices before traffic, team ownership, or operational constraints justify it.

The product's core runtime should have two independent but connected paths:

- **Learning path:** API → published course release → lesson renderer → user interaction → progress/assessment writes. This path must not call an LLM for ordinary operations.
- **Intelligence path:** learning events → profile/mastery updates → agent task decision → optional model/tool execution → proposed plan/content changes → user-visible result.

## Workstream map

| Workstream | Main deliverable | Priority |
|---|---|---|
| W0 Fork audit and baseline | Verified module map, pinned release/commit, regression baseline | P0 |
| W1 Course domain | Course/module/lesson/release/enrollment model | P0 |
| W2 Lesson content runtime | Typed blocks, editor, renderer, validation, assessment | P0 |
| W3 Learning records | Progress, attempts, mastery evidence, notes | P0 |
| W4 Personal agent | Structured profile/memory, event triggers, planner, tutoring tools | P1 |
| W5 Cloud foundation | Auth, tenancy, storage, queue, LLM gateway, observability | P0 |
| W6 Sharing & portability | private/group/org access, package import/export | P1 |
| W7 Marketplace | catalog, creator onboarding, moderation, paid distribution | P2 |

## Release shape

### Release 0 — Fork-ready foundation
- Fork and pin upstream v1.7.0 or a later version only after deliberate re-audit.
- Preserve attribution and license files.
- Reproduce upstream setup and tests.
- Map frontend routes, backend routers/services, Book Engine, course study, memory, agent runtime, storage, auth, and tasks.
- Add architecture decision records (ADRs) before introducing core domain tables.

### Release 1 — Course-native learning MVP
- A course is a first-class product entity, not merely a prompt or chat session.
- Creators create modules and lessons.
- Lessons contain versioned typed blocks.
- Published lessons render without model access.
- Objective assessment is graded deterministically.
- Learners can enroll, resume, and track progress.
- Private access and basic sharing work safely.

### Release 2 — Personal learning loop
- User goals and profile.
- Learning event ingestion and evidence-backed mastery.
- Daily schedule and revision queue.
- Master Agent can recommend, explain, and re-plan.
- Every agent action has a reason, evidence, and safe confirmation boundary.

### Release 3 — Hosted product hardening
- Self-service onboarding, tenant isolation, quota/usage metering, backups, operational tools.
- Background content generation with resumability and review.
- Object storage/CDN for assets.
- Privacy controls and account deletion/export.

### Release 4 — Creator and marketplace ecosystem
- Creator profiles and public listings.
- Moderation, reporting, takedown and license metadata.
- Immutable course releases and update policy.
- Marketplace payments only after tax, refunds, chargebacks, creator verification, and support processes are designed.

## Dependency order

1. Fork audit → domain decisions.
2. Content model + release model → block registry and lesson editor.
3. Published renderer + progress writes → assessment and learner journey.
4. Event model + learner profile → mastery and planner.
5. Tenant/auth/storage → safe sharing and hosted launch.
6. Course package format → marketplace import/export.
7. Moderation and billing → public monetization.

Some work can run in parallel after interfaces are agreed, but do not build marketplace payments before immutable releases, ownership, license metadata, and moderation exist.

## Architecture principle: modular monolith first

Suggested first deployable units:
- Next.js web application (learner, creator, marketplace, admin surfaces).
- FastAPI application with modular routers/services by domain.
- PostgreSQL for relational source of truth.
- S3-compatible object storage for uploaded and generated assets.
- Redis or equivalent queue/cache for background work; keep a queue abstraction so it can be replaced.
- Worker process for generation, parsing, notifications, and scheduled tasks.
- LLM gateway/provider adapter for all model calls.

PostgreSQL can use a vector extension only where semantic retrieval is useful. Do not make vector search the authoritative store for user profile, enrollment, progress, or course content.

## What not to do

- Do not make every lesson load an agent session.
- Do not store full course content inside a user's memory object.
- Do not clone a course per learner to represent progress.
- Do not let AI directly publish content without validation and creator approval.
- Do not execute arbitrary marketplace HTML/JS in the main application origin.
- Do not expose tenant filtering only in frontend queries.
- Do not start with a large microservice fleet.
- Do not let the master agent silently rewrite a learner's schedule or profile without recording the change and its rationale.

## Engineering gates

### Gate A — Baseline is real
- Exact upstream tag and commit recorded.
- Existing tests run and their failures documented.
- License/notice inventory started.
- A local clone can be built by a second developer from a clean machine.

### Gate B — Lesson is independently useful
- Published course loads with model provider unavailable.
- Quiz submit and progress update are deterministic.
- Lesson state survives refresh and device switch.

### Gate C — Isolation is proven
- User A cannot read or mutate User B's private course, learner records, assets, or agent memory.
- Group/org permissions are enforced server-side.
- Background jobs cannot cross tenant boundaries through untrusted payload IDs.

### Gate D — Agent is useful and economical
- Agent can explain why a recommendation was made.
- Model calls are not made for ordinary rendering/progress operations.
- Replanning is event-driven and bounded.
- Usage, latency, failures, and token costs are observable.

### Gate E — Marketplace is safe to open
- Immutable releases and explicit licenses.
- Review/moderation and abuse reporting.
- Asset scanning and interactive-content sandboxing.
- Takedown and version rollback workflow.
