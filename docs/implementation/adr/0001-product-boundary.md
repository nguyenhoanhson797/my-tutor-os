# ADR 0001: Product domain inside the audited DeepTutor checkout

Status: proposed for Gate A.

DeepTutor v1.7.0 source is pinned at f9a687575f345cdc570f1031f7494a193d59b6b6. Keep its Next.js/FastAPI apps and private durable capability runtime. Add tenant-aware course domains at deeptutor/platform and UI at web/features/platform with /learn, /create and /explore routes. Product PostgreSQL owns canonical records; upstream SQLite/JSON files remain isolated per tenant+subject capability state. This is an extension of the upstream checkout, not a standalone replacement.

Actual SDK moved from documented deeptutor/app.py to deeptutor/app/facade.py and app/service.py. Integration uses start_turn/stream_turn/cancel_turn and never bypasses durable state. BookStorage's synchronous single-process assumption prohibits multiworker reuse. Approved product `deeptutor.platform.app:create_app` (identity-owned) mounts only product authorized routers; upstream SDK is worker-private. Product endpoints never inherit auth-disabled access or first-registration operator bootstrap. Coordinator owns frontend proxy integration and ensures upstream administration is not publicly reachable. Identity owns migration config/root platform_migrations and ordering.

Upstream Book renderer couples edits, generated status, per-book navigation and quizzes. Reuse safe leaf presentation patterns selectively, not that component as the product domain boundary. One product LessonBlocks renderer serves preview and learner views; upstream Book engine remains available behind adapters where safe. Ordinary authoring, reading and objective grading need no model.

Consequence: cloud storage/tenancy/release invariants require new repositories and explicit upstream context/storage adapters. No DATABASE_URL illusion and no shared user workspace. Preserve source licenses/notices. Complete shipped dependency and asset license inventory remains a separate release gate.
