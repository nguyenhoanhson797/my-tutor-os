# DeepTutor course platform implementation plan

> For agentic workers: use `subagent-driven-development` to execute bounded tasks. The human approved this design/plan on 2026-10-31 with "approve and start" and requested extensive subagent use.

**Goal:** Deliver the full locally runnable course platform described in the approved design, built on audited DeepTutor source.

**Architecture:** Keep a Next.js/FastAPI modular monolith where the upstream audit supports it. Product-owned domains protect immutable content and private learning records; optional AI runs through scoped adapters and bounded workers.

**Tech stack:** DeepTutor's verified runtime versions, Next.js, FastAPI, PostgreSQL, S3-compatible storage, Redis-compatible queue and Python workers. Proposed new-domain tooling: SQLAlchemy/Alembic; local services: Docker Compose, MinIO and mail sink.

**Spec:** `docs/superpowers/specs/2026-10-31-deeptutor-platform-design.md`.

## Verified upstream inputs

Coordinator-reported source audit: `v1.7.0` commit `f9a687575f345cdc570f1031f7494a193d59b6b6` (not annotated tag object `a44d28a6...`); root Apache-2.0 license plus three MIT component notices. Runtime: Python `>=3.11,<3.15`, Next.js `^16.2.3`, React `^19`, recommended Node 22 LTS. Setup instructions: in upstream web run `npm ci --legacy-peer-deps`; in the source environment install `requirements/full.txt`, then `pip install -e . --no-deps`. No successful local install/test result is implied.

Upstream storage remains SQLite/JSON/files regardless of product `DATABASE_URL`. Isolate synchronous single-process `BookStorage` in a single-worker capability host; keep product PostgreSQL separate. Use `TurnApplicationService`/SDK facade with durable turns and `UsageTracker`, not direct `ChatOrchestrator`. Upstream auth-off/first-registrant-admin defaults require product deny-by-default controls and explicit bootstrap. Disable arbitrary code execution; native Windows sandboxing is best effort. Local Node26/version mismatch and unavailable Docker daemon are setup blockers to resolve, not reasons to claim a passing runtime.

Readiness inventory: Python 3.11.15 and 3.13.7, uv 0.12.15, Node 26.5.1/npm 11.17, Git 2.51, Docker 28.4/Compose 2.39. Use Python 3.11 venv and isolated Node 22 after approval. PostgreSQL/Redis/MinIO are not on PATH, so local integration requires a working Docker daemon and loopback-only Compose services. Product PostgreSQL must not be silently replaced with SQLite.

## Global constraints

- Foundation, design and staged execution are approved. Task status and evidence live in `docs/implementation/PROGRESS.md`.
- Preserve existing blueprint files and user work. No Git initialization or commits without a repository and authorization.
- Pin the actual upstream full SHA and preserve required licenses/notices before reuse.
- Published releases are immutable; enrollment pins a release; answer keys never enter reader payloads.
- Deterministic reading, grading, progress and scheduling work without model configuration.
- Tenant/object authorization applies to APIs, assets, exports, workers and agent tools.
- External accounts, deployments, paid services and marketplace commerce are not provisioned by default.
- Proposed physical module paths below are relative to an audited upstream application checkout, not files claimed to exist today. Gate 0 must map them to actual upstream paths and produce bounded subsystem plans before writes begin.

## Review focus

- Stale/concurrent draft saves return a conflict instead of silently overwriting content (task 2).
- Revoked grants and changed memberships cannot survive through cached/signed access beyond the documented expiry policy (tasks 1 and 4).
- Replayed submissions and outbox deliveries do not duplicate scores, progress or plans (tasks 3 and 5).
- Hostile archives, redirects, MIME mismatches and unsafe diagrams cannot escape ingestion controls (tasks 2 and 4).
- Provider outage, budget exhaustion and prompt injection cannot block reading or authorize agent mutations (task 6).

## Team ownership and dependencies

Coordinator owns shared contracts, root integration, migration ordering, runtime configuration and task dispatch. Planning agent owns these two planning documents and `HANDOFF.md`. No worker edits another owner's files without coordination.

| Worker | Owned scope | Dependency |
|---|---|---|
| Baseline | Upstream audit, component map, ADR proposals | Design approval |
| Identity/platform | Identity, authorization, assets, durable jobs/outbox and foundational migrations | Baseline/path gate |
| Course backend | Course drafts/releases/block validation and feature migrations | Actor/block contracts |
| Learning backend | Enrollment/progress/attempts/grading and feature migrations | Release and permission contracts |
| Creator frontend | Creator routes/editor components | Block schema and draft API |
| Learner frontend | Learner routes/shared renderer | Reader/assessment API; renderer contract agreed with creator |
| Sharing/catalog | Grants/package/catalog/moderation/org features | Courses/assets/permissions |
| Planner/agent | Goals/evidence/plans/memory, job consumers and provider gateway/UI | Foundation job/outbox contracts, learning events and scoped context |
| QA | Cross-domain end-to-end fixtures/tests | First stable vertical slice |
| Independent reviewer | Read-only integration/security review | Integrated delivery |

Separate feature migration files; only coordinator orders/registers them. Shared renderer and contracts each have one writer. Start dependent agents only after their gate. API-only and UI-only workers can run concurrently against frozen contracts. Use a fresh independent reviewer for substantial delivered slices and final review, not a new agent for every trivial check.

## Task 0: Verify and map the foundation

Files: create an upstream checkout at `C:\Users\LENOVO\Desktop\my-tutor-os\application`; baseline agent owns `docs/implementation/UPSTREAM_AUDIT.md`, `docs/implementation/CONTRACTS.md`, `docs/implementation/FILE_OWNERSHIP.md`, `docs/implementation/adr/`. Runtime agent owns runtime scripts/Compose and isolated Node 22 tooling outside the app while cloning is in progress. Planning agent owns `docs/implementation/PROGRESS.md` and `HANDOFF.md`, not those baseline/runtime files.

Interfaces: produces pinned source SHA, real module paths, runtime commands, reuse map and canonical contracts from the design. Proposed `ActorContext`, block envelope, error payload and event names are finalized here.

- [ ] Verify official repository/tag/full SHA and license/NOTICE/dependency inventory. If planned source is unavailable, stop for an amended baseline decision.
- [ ] Preserve the verified audit inputs above and expand them into exact local paths/component decisions. Source/tag/license inspection is complete; runtime reproducibility and full dependency inventory are not yet complete.
- [ ] Reproduce upstream documented setup/start/tests/lint/type checks; record exact commands and outcomes, including pre-existing failures.
- [ ] Trace renderer, editor, agent, auth, filesystem and task boundaries; decide reuse/extend/replace component by component.
- [ ] Map each later task's proposed module paths to actual upstream layout, freeze interfaces and write small subsystem implementation plans with exact files, signatures and narrow test commands.
- [ ] Define retention, store/subject ownership and deleted-subject restore handling for product PostgreSQL, upstream SQLite/JSON/files/durable turns, S3 assets, jobs and caches. Require a deletion ledger or equivalent rollback-resistant suppression mechanism applied before restored access or workers resume.
- [ ] Gate A review: approve source-informed decisions before feature work. Do not claim reuse from a reference excerpt alone.

## Task 1: Identity, tenant and local runtime foundation

Proposed modules: `identity/{models,schemas,service,router}.py`, `permissions.py`, `assets/{models,service,router}.py`, `jobs/{models,service,dispatcher}.py`, `events/outbox.py`, foundation migrations; auth/workspace web routes; local Compose and environment example owned by coordinator. Tests: `tests/identity/test_sessions.py`, `tests/security/test_object_access.py`, `tests/jobs/test_durability.py`, `tests/events/test_outbox.py`.

Interfaces: `resolve_actor(session, active_tenant) -> ActorContext`; `authorize(actor, action, resource) -> None`; assets return authorized references, never arbitrary filesystem paths. API errors follow the frozen error payload.

Platform-owned job interfaces: `enqueue_job(transaction, actor, kind, resource_ref, idempotency_key) -> Job`; `get_job(actor, job_id) -> JobView`; `append_event(transaction, actor, event_type, subject_ref, idempotency_key) -> OutboxEvent`; `claim_job(worker_scope, job_id, lease_seconds) -> JobLease`; `recover_expired_jobs(now) -> RecoveryReport`. Job/outbox writes share the domain transaction. Workers reauthorize scoped records, use leased state transitions and suppress deleted subjects. Duplicate commands return the existing result; queue loss is recoverable from product PostgreSQL.

- [ ] Add failing signup/session/logout/recovery-token and two-tenant negative authorization tests, including expired tokens and revoked membership.
- [ ] Run those narrow tests and confirm the expected missing/incorrect behavior.
- [ ] Implement secure cookie sessions, CSRF protection for mutating requests, personal/org membership and deny-by-default object policy using audited upstream auth where safe.
- [ ] Replace unsafe auth defaults with explicit operator bootstrap; reject unauthenticated API/capability access even when upstream auth is disabled.
- [ ] Add PostgreSQL migrations and local service wiring, asset metadata/size/MIME/quarantine policy, authorized object delivery and email adapter with an explicitly local sink.
- [ ] Add failing transaction-rollback, duplicate-enqueue, broker-loss, expired-lease recovery, cross-tenant job-read and deleted-subject job-suppression tests; confirm expected failures.
- [ ] Implement minimal durable Job/outbox models and the interfaces above before task 3 progress writes or task 4 package jobs begin. Redis is dispatch transport, not the authoritative job store.
- [ ] Pass narrow checks and migration smoke checks. Record exact commands in the subsystem plan and HANDOFF; do not claim real email or hosted identity.

## Task 2: Courses, editor and typed renderer

Proposed modules: `courses/{models,schemas,service,router}.py`, `content/registry.py`, course migrations; web creator routes, `blocks/editor/`, `blocks/renderer/`, one shared block contract package. Tests: `tests/courses/test_releases.py`, `tests/content/test_registry.py`, editor component tests.

Interfaces: `publish_course(actor, course_id, expected_revision) -> CourseRelease`; draft CRUD uses revision checks; `get_reader_release(actor, release_id)` removes protected keys/instructor-only data. Shared renderer consumes validated learner block envelopes only.

- [ ] Add failing immutable-release, stale-save, block-validation, protected-answer projection and keyboard editor tests.
- [ ] Run focused checks and confirm failures before implementation.
- [ ] Implement course/module/lesson metadata and ordering, typed validators and all MVP blocks enumerated in the spec. Validate safe rich text, diagrams, MIME and allowlisted embeds; execution remains disabled.
- [ ] Implement autosave/conflicts, accessible insert/move/edit/duplicate/delete/undo basics, shared preview, validation, publish/history and release diff.
- [ ] Pass backend/component checks; verify editing a draft cannot mutate a published/enrolled release. Defer incompatible upstream blocks with an explicit report, not silent data loss.

## Task 3: Complete the deterministic learner slice

Proposed modules: `learning/{models,schemas,service,router,grading}.py`, learning migrations; learner reader/course routes. Tests: `tests/learning/test_attempts.py`, `tests/learning/test_progress.py`, `e2e/deterministic-course.spec.ts`.

Interfaces: `enroll(actor, release_id) -> Enrollment`; `submit_attempt(actor, enrollment_id, assessment_id, responses, idempotency_key) -> AttemptResult`; `save_progress(actor, enrollment_id, lesson_id, update, idempotency_key) -> Progress`. Parentage and grants are checked server-side.

Consumes task 1 `append_event` inside progress/attempt transactions; learning does not introduce a second outbox or independently owned job schema.

- [ ] Add failing no-model end-to-end, repeated-submit, retake-policy, wrong-release block and private-note tests.
- [ ] Confirm expected failures with focused commands.
- [ ] Implement enrollment, private notes/bookmarks/reflections, deterministic grading, feedback/retakes, block/lesson/course completion and resume.
- [ ] Implement explicit release-upgrade preview/mapping; changed assessment scores never carry automatically.
- [ ] Gate B: creator publishes; authorized second user completes and resumes after logout/login with models disabled. Pass release pinning, answer-key exclusion and unauthorized-user tests.

## Task 4: Sharing, organizations and course packages

Proposed modules: `sharing/`, `organizations/`, `portability/{manifest,exporter,importer,router}.py`; organization/share/import/export UI. Tests: `tests/sharing/test_grants.py`, `tests/portability/test_packages.py`.

Interfaces: course policy recognizes scopes/roles from the spec; `export_release(actor, release_id) -> ExportJob`; `import_package(actor, upload_id) -> ImportReport` reports license/assets/component compatibility and creates a private draft.

Consumes task 1 `enqueue_job`/`get_job` for package operations and its scoped lease/recovery contracts; package workers reauthorize the release and uploaded asset when execution begins.

- [ ] Add failing grant-revoke, wrong-tenant export, checksum mismatch, traversal, duplicate-path, expansion-limit and unsupported-mandatory-block tests.
- [ ] Run focused tests and confirm failures.
- [ ] Implement invitations/grants, group/org ownership and private libraries/assignments without leaking learner-private data.
- [ ] Implement `.coursepkg` validation/export/import, attribution/license preservation and editing restrictions; quarantine assets and reject unsafe packages before extraction.
- [ ] Gate C: round-trip assets/content/attribution across authorized accounts; private learner state absent; hostile archives and unauthorized access rejected.

## Task 5: Evidence, planner and controlled memory

Proposed modules: `planner/`, `mastery/`, `memory/`, `events/consumers/`, feature migrations; goals/plan/privacy web routes. Tests: `tests/planner/test_schedule.py`, `tests/events/test_delivery.py`, `tests/memory/test_controls.py`. The foundation worker retains ownership of `events/outbox.py` and durable job contracts.

Interfaces: `propose_plan(actor, goal_id, availability) -> PlanProposal`; `accept_plan(actor, proposal_id, revision) -> LearningPlan`; events carry stable IDs and reload authorized source records; memory includes provenance/confidence/source/user-confirmation.

- [ ] Add failing availability/prerequisite, duplicate-event, proposal-before-acceptance, memory-delete and personalization-opt-out tests.
- [ ] Run narrow tests and confirm failures.
- [ ] Consume the task 1 transactional outbox through idempotent evidence/planner consumers; implement transparent multi-event evidence and deterministic daily/review schedule calculations without redefining the job/outbox foundation.
- [ ] Implement goal/history-backed next-lesson rationale, plan accept/edit/skip/snooze/reschedule and memory inspect/correct/export/delete controls.
- [ ] Pass replay and privacy tests; show rationale and assumptions without implying a quiz miss proves permanent low mastery.

## Task 6: Audited AI integration and resilient jobs

Proposed modules: `agent/{adapters,gateway,tasks,policy,router}.py`, worker entrypoint; tutoring/drafting/task-status UI. Tests: `tests/agent/test_policy.py`, `tests/agent/test_failures.py`, `tests/jobs/test_retry.py`.

Interfaces: `start_task(actor, task_type, inputs, idempotency_key) -> AgentTask`; `get_task(actor, task_id) -> AgentTaskView`; source adapters provide only authorized course/profile context. Task states include queued/running/succeeded/failed/cancelled with resumable draft results.

Consumes task 1 durable jobs, authorization, idempotency, lease and recovery contracts. This task adds agent-specific consumers, budgets, provider behavior and task-status UI, not a competing foundational queue/job implementation.

- [ ] Add failing tenant-context, prompt-injection/tool-denial, output-schema, budget, timeout and retry/cancellation tests using deterministic provider fixtures.
- [ ] Run narrow checks and confirm failures.
- [ ] Reuse audited DeepTutor capabilities behind scoped content/progress/context/storage adapters; implement bounded gateway, finite retry, quotas/metering and provenance.
- [ ] Invoke `TurnApplicationService`/SDK facade with durable turn state and `UsageTracker`; serialize access to upstream SQLite/JSON/files in a single-worker host. Verify product PostgreSQL isolation and prevent cross-user workspace reuse.
- [ ] Implement creator-approved outlines and async draft blocks, grounded selected-content help and review-only publication. Protected mutations require confirmation.
- [ ] Gate D: provider-disabled/outage flows remain honest and reading works; model output cannot publish, grant access or mutate plans by itself. Live-provider verification requires explicit configured credentials and approved data handling.

## Task 7: Curated catalog, moderation and administration

Proposed modules: `catalog/`, `moderation/`, `reporting/`, `admin/`; Explore/creator/admin routes. Tests: `tests/catalog/test_visibility.py`, `tests/moderation/test_lifecycle.py`, `tests/reporting/test_privacy.py`.

Interfaces: listings point to approved immutable releases; verified-use reviews require authorized enrollment; aggregate org reporting follows explicit visibility policy. Moderation actions produce audit events.

- [ ] Add failing private-course search leakage, review eligibility, suspended-listing access and private-reflection reporting tests.
- [ ] Run narrow checks and confirm failures.
- [ ] Implement search/filter/preview, creator pages, curated listing review, reports/takedown/appeal and organization administration/aggregate reporting.
- [ ] Pass lifecycle/privacy checks. Clearly mark commerce as unavailable; do not implement simulated purchases or payouts.

## Task 8: Operational hardening, independent review and handoff

Proposed modules: operations/account lifecycle code, integration tests, runtime Compose/CI, setup/security/backup runbooks; coordinator-owned integration and planning-agent-owned `HANDOFF.md`. Tests: `tests/operations/test_account_lifecycle.py`, `e2e/platform-journeys.spec.ts`, backup/restore rehearsal script.

Interfaces: account export excludes secrets and documents included data; deletion handles owned org content and Gate A retention policy; audit and usage record correlation IDs with no private content/secrets. Lifecycle operations address product PostgreSQL plus isolated upstream SQLite/JSON/files/durable turns, S3 assets, pending jobs and caches/indexes.

- [ ] Add failing multi-store account export/delete, deleted-subject pending-job suppression, old-snapshot resurrection, asset-reference restore, job recovery, rate-limit and redaction checks; run to confirm expected failures.
- [ ] Implement structured logs/metrics, quotas/audit/admin controls, lifecycle operations, backup/restore tooling, health checks and documented environment setup.
- [ ] Export/delete subject-owned product records, upstream workspaces/SQLite/JSON/files/durable turns and S3 assets; cancel pending jobs and purge derived caches/indexes. Preserve organization content only under explicit ownership policy and document backup retention.
- [ ] Restore a coordinated product PostgreSQL/upstream-state/S3 snapshot in isolation; apply the rollback-resistant deletion ledger before access/workers resume, reconcile jobs and rebuild only permitted caches. Verify deleted data cannot reappear or replay after restoring a pre-deletion backup.
- [ ] Run integrated model-disabled journeys, all resource-class tenant negative tests, dependency/secrets scans, accessibility checks and a real local backup restore.
- [ ] Dispatch an independent read-only security/integration review covering package ingestion, assets/SSRF, session/authorization, agent tools and release invariants; fix findings in scoped owners' modules and rerun affected checks.
- [ ] Update HANDOFF with actual source SHA, files/features delivered, reproducible commands and results, failures/skips, service configuration, migrations, risks and next work. Claim completion only for verified scope; leave external services and commerce explicitly deferred.

## Execution approval

The human approved design and execution on 2026-10-31. Task 0 is in progress; tasks 1-8 are pending until their dependency gates pass. Task 0 converts source-dependent paths into exact subsystem plans, then the coordinator rules on Gate A and dispatches non-overlapping feature agents. No repeated human approval is needed for ordinary plan tasks. Destructive/security-sensitive/external actions still require the applicable authorization. Record amendments, reviews and actual checks in `docs/implementation/PROGRESS.md`.
