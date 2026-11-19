# File ownership and Gate A briefs

Paths relative to monolith/application/. Only listed owner writes a shared file. Coordinator registers routers/migrations and merges cross-scope changes. All briefs require focused failing behavior checks before implementation and offline fixtures; real PostgreSQL integration is separately required, never substituted with SQLite.

| Owner | Exact owned roots and shared exceptions | Narrow verification |
|---|---|---|
| Baseline | Blueprint docs/implementation/{UPSTREAM_AUDIT,CONTRACTS,FILE_OWNERSHIP}.md and adr/; source acquisition/venv | module requirement drift, packaging/module baseline |
| Identity/platform foundation | deeptutor/platform/{config.py,database.py,context.py,errors.py,permissions.py,dependencies.py,app.py,models.py,registry.py,identity/,assets/,jobs/,events/outbox.py}; tests/platform/{conftest.py,identity,assets,jobs,events,security}/; alembic.ini and platform_migrations/ env/base0001_platform and feature revision ordering | .venv/Scripts/python.exe -m pytest tests/platform/identity tests/platform/jobs tests/platform/events tests/platform/security |
| Course backend | deeptutor/platform/{courses/,content/}; tests/platform/{courses,content}/; course revision | pytest tests/platform/courses tests/platform/content |
| Learning backend | deeptutor/platform/learning/; tests/platform/learning/; learning revision | pytest tests/platform/learning |
| Creator frontend | web/features/platform/{creator/,contracts.ts,api.ts}; web/app/(platform)/create/; matching component tests | npm run test:unit -- features/platform/creator; npm run typecheck |
| Learner frontend | web/features/platform/{learner/,blocks/}; web/app/(platform)/learn/; matching tests; shared LessonBlocks renderer ONLY writer | npm run test:unit -- features/platform/blocks features/platform/learner; npm run typecheck |
| Sharing/catalog | deeptutor/platform/{sharing,organizations,portability,catalog,moderation,reporting}/; tests/platform equivalents; feature migrations; web/features/platform/discovery/, web/app/(platform)/explore/ | pytest tests/platform/sharing tests/platform/portability tests/platform/catalog |
| Planner/agent | deeptutor/platform/{planner,mastery,memory,agent,events/consumers}/; matching tests/migrations; web/features/platform/planner/ and agent/ | pytest tests/platform/planner tests/platform/memory tests/platform/agent |
| Operations | deeptutor/platform/operations/; tests/platform/operations/; account/admin UI by coordinator assignment | pytest tests/platform/operations |
| Runtime | scripts/platform/, monolith/deploy/platform/, new product requirements/lock; isolated Node22 and services | dependency check, Compose config, backend/frontend startup |
| Coordinator | deeptutor/platform/{__init__.py,router.py}; web/app/(platform)/layout.tsx; web/proxy.ts/next.config files; root integration/e2e; NEVER raw upstream API registration into product app | integrated model-disabled journeys, migration smoke |
| Planning | Blueprint design/plan and docs/implementation/PROGRESS.md | factual evidence matching |

## Bounded subsystem briefs

Foundation: implement frozen ActorContext/auth+CSRF, deny-by-default ResourceRef authorization, PostgreSQL session/tenant/membership schema, scoped asset quarantine/delivery, jobs+outbox in same transaction. No first-registrant-admin behavior. Include expiry/revocation/rollback/broker-loss/deleted-subject negatives. SQLAlchemy sessions injected into services; consumers never own alternate jobs/outbox tables.

Course: implement draft shape,14 validators, If-Match revisions, immutable publication hash, learner projection, protected keys. Keep rich_text Markdown and diagram strict; no arbitrary runtime. Helpers publish_course and get_reader_release exactly as contracts. Coordinate private grading storage read service with learning owner, not response leaking.

Learning: enrollment exact release, deterministic four quiz graders,3-attempt default, per-block completion and resume, owned notes/reflections, upgrades with explicit mapping. Append events using foundation transaction. Never copy changed assessment scores. Reader returns authorized projected content. Tests duplicate keys and wrong-release IDs.

Creator: platformFetch/types sole frontend contract owner; /create course CRUD/order/edit, all14 palette, autosave412 conflicts, preview imports learner's LessonBlocks, validate/publish/history. No competing renderer. Wire session/CSRF before mutations. Build offline fixtures that match exact HTTP shapes.

Learner: /learn library/course/reader/resume, shared LessonBlocks and accessible response controls, private notes/flashcard/reflection, feedback/retake state, no answer keys or models. Preview callbacks must not persist. Consume creator-owned types/client, negotiate edits through coordinator.

Sharing/catalog: reauthorize grants/import/export workers; .coursepkg hostile archive limits/checksum/license, no learner data, private draft import. Catalog points approved immutable releases; verified enrollment reviews; private source absent from search. Organization reporting excludes notes/reflection/memory. Commerce unavailable.

Planner/agent: consume foundation outbox idempotently; evidence with provenance, deterministic proposal/accept/snooze and controlled memory. Scoped adapters reuse actual upstream facade in single capability host. Disabled provider honest503 without disrupting reading. No model-authorized publication/grants. Durable job leases/budget/cancel finite limits; no alternate queue authority.

Operations: implement CONTRACTS retention/deletion ledger and coordinated restore across PostgreSQL/upstream/S3/jobs; older backup cannot resurrect a deleted subject. Content-free logs/audit, account export excludes credentials. Do not claim live infra backup tests until real services run.
