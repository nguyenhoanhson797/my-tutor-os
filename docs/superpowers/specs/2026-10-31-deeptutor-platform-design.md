# DeepTutor course platform design

Status: approved for implementation on 2026-10-31. The human explicitly said "approve and start" after choosing DeepTutor and extensive subagent use. Execution does not authorize production deployment or out-of-scope external actions.

## Outcome and current state

Build a complete locally runnable course-native learning platform on an audited DeepTutor foundation. A creator can author and publish structured courses; learners can enroll, complete assessments, resume, plan their learning and request optional AI help. Include private collaboration, course portability, curated discovery, moderation and operational controls.

The original workspace is a blueprint, not a product implementation. Its root `package.json` is package metadata, and the blueprint root is not a Git repository. A separate upstream source audit has now been completed and reported through the coordinator; that audit is not a delivered product or a passing install/test baseline. Preserve the existing blueprint, examples and reference files. Never mark planning artifacts as delivered features.

## Approved foundation and audit gate

Use official HKUDS/DeepTutor as the foundation, not a standalone replacement. The upstream audit verified tag `v1.7.0` resolves to commit `f9a687575f345cdc570f1031f7494a193d59b6b6`. Its annotated tag object beginning `a44d28a6` is not the commit SHA. Tagged root `LICENSE` is Apache-2.0; `THIRD_PARTY_NOTICES` contains three MIT component notices. Preserve both, then inventory the actual shipped dependencies and assets.

Verified runtime constraints are Python `>=3.11,<3.15`, Next.js `^16.2.3` and React `^19`; recommend Node 22 LTS. Upstream web installation uses `npm ci --legacy-peer-deps`. Python setup uses `requirements/full.txt`, then `pip install -e . --no-deps`. These are audited setup instructions, not commands already verified as passing locally.

Audit findings change the storage/integration boundary: upstream uses SQLite plus JSON/files, and setting `DATABASE_URL` does not migrate that runtime to PostgreSQL. `BookStorage` performs synchronous writes with single-process assumptions. Keep product PostgreSQL separate and isolate upstream capability execution in a single-worker host behind storage/context adapters. Product records, permissions and durable job state remain canonical; upstream workspace files are private implementation state, not the product tenancy boundary.

Integrate through `TurnApplicationService` or its SDK facade, using durable turns and `UsageTracker`, not direct `ChatOrchestrator` calls. Upstream authentication is off by default and promotes the first registrant to admin. Product signup must use deny-by-default authorization and explicit operator bootstrap; never expose that default publicly.

Audit frontend routes, Book/block renderer, authoring, Course Study, progress, memory, agent runtime, authentication, filesystem assumptions, queues and dependencies. Produce a reuse/extend/replace map. Existing capabilities are candidates, not proven production components. Keep useful upstream implementation behind course-content, progress, agent-context and storage adapters. Do not rewrite the runtime before this audit.

Stop and report if the planned tag is unavailable, upstream topology differs materially, setup is blocked or licensing prevents the intended reuse. Changing to standalone implementation requires another human decision.

## Proposed defaults

- Start with adult self-directed technical learners and a sample HTTP Fundamentals course. This is a proposed initial audience, not an approved exclusion of future audiences.
- Develop and verify locally first. Do not claim a hosted production service.
- Keep DeepTutor's Next.js and FastAPI direction where the source audit supports it. Use a modular monolith, PostgreSQL canonical data, S3-compatible object storage, Redis-compatible queue and Python workers.
- Use SQLAlchemy/Alembic for new relational domains if compatible with audited upstream conventions. Use MinIO and a local mail sink in development. Keep model, email and storage providers behind adapters.
- Follow audited upstream runtime versions and lock dependencies. Vendor-specific hosting, authentication and model decisions remain separate from local functionality.

Local readiness reported by the coordinator: managed Python 3.11.15 and 3.13.7, uv 0.12.15, Node 26.5.1/npm 11.17, Git 2.51, Docker 28.4 and Compose 2.39. Docker daemon is unavailable; `psql`, Redis and MinIO binaries are absent from PATH. Use a Python 3.11 virtual environment and isolated Node 22 tooling after approval. Run real PostgreSQL/MinIO/Redis through Compose with loopback-only published ports once Docker is available; never substitute SQLite for product PostgreSQL or claim missing infrastructure was verified. Native Windows execution sandboxing is best effort; arbitrary code execution stays disabled for public/product content. No root Git initialization is assumed.

## Domain and interface boundaries

Add product-owned identity/tenancy, course/release, learning/assessment, planner/evidence, memory/agent, sharing/portability, catalog/moderation and operations domains. Choose final physical paths after the audit; do not impose a second application over the upstream app by accident.

Canonical records live in PostgreSQL. Tenant-aware keys, server object authorization and scoped jobs protect all resource classes. Personal and organization workspaces have explicit memberships and roles. Sharing grants never confer access to private learner notes, reflections or memory.

Published releases are immutable snapshots with stable content IDs and hashes. Enrollment pins an exact release. Progress and immutable attempts are separate learner records. Upgrades are explicit and do not transfer scores to changed assessments without a documented equivalence rule.

Freeze these contracts before parallel implementation:

- `ActorContext`: authenticated user ID, active tenant ID, roles and scoped permissions, resolved server-side.
- REST `/api/v1`, typed errors `{code, message, details, request_id}`, cursor pagination and revision/ETag checks on draft updates.
- Versioned block envelope `{id, type, schemaVersion, data, presentation?, completionPolicy?, sourceRefs?, visibility?}` with a discriminated registry per block type.
- Idempotency keys on progress/job commands, transactionally committed outbox events, worker authorization when reloading records.
- Platform foundation owns durable product jobs and transactional outbox from the first slice. Enqueue, authorization, idempotency, leased execution and recovery contracts exist before learning events or package exports consume them. Redis transports notifications; PostgreSQL remains authoritative for job state.
- Private answer keys remain server-side. Reader payloads exclude keys and instructor-only blocks.
- Same block renderer serves preview and reader. No lesson render, objective grading or progress operation invokes a model.

## Required scope and source map

| Area | Deliverable | Source |
|---|---|---|
| Identity and onboarding | Signup, email verification/recovery interfaces, sessions, personal/org workspaces, membership and role controls | `docs/01_PRODUCT_REQUIREMENTS.md`, sections 3 and 5; `docs/07_CLOUD_SAAS_ARCHITECTURE.md`, sections 3 and 6 |
| Course authoring | Course/module/lesson metadata and stable ordering; accessible editor, autosave/conflict handling, preview/validate/publish, release history and explicit upgrades | `docs/03_COURSE_AND_LESSON_MODEL.md`; `docs/04_LESSON_BLOCK_SYSTEM.md`, sections 5 and 6 |
| Typed content | Heading, rich text, callout, image, file, video, code, diagram, single/multiple choice, true/false, fill-blank, flashcards and private reflection | `docs/04_LESSON_BLOCK_SYSTEM.md`, section 4 |
| Learning | Enrollment, deterministic assessments and configurable retakes/feedback, progress/completion, resume, notes/bookmarks and evidence | `docs/01_PRODUCT_REQUIREMENTS.md`, sections 3 and 5; `docs/08_DATA_MODEL_API.md`, sections 5 and 6 |
| Personal learning loop | Goals/profile, transparent evidence, deterministic schedule/review calculations, plan proposals with accept/edit/snooze, memory inspect/correct/export/delete and personalization opt-out | `docs/05_PERSONAL_LEARNING_AGENT.md` |
| Optional AI | Grounded lesson help, outline and block draft generation, next-lesson rationale, scoped tasks with provenance, quotas, cancellation/retry and creator review before publication | `docs/04_LESSON_BLOCK_SYSTEM.md`, sections 8 and 9; `docs/05_PERSONAL_LEARNING_AGENT.md`, sections 5 and 10 |
| Sharing and portability | Private/invited/group/org/unlisted/public policy, ownership-independent grants, safe `.coursepkg`, checksums/assets/licenses and unsupported-block reports | `docs/03_COURSE_AND_LESSON_MODEL.md`, section 9; `docs/06_MARKETPLACE_AND_SHARING.md` |
| Discovery and administration | Curated catalog, search/filter/preview, creator pages, verified-use reviews, reports/moderation, org library/assignments and policy-governed aggregate reporting | `docs/01_PRODUCT_REQUIREMENTS.md`, section 1; `docs/06_MARKETPLACE_AND_SHARING.md`, sections 3 and 7 |
| Operations and privacy | Asset metadata and authorized delivery, background jobs, audit/usage, limits, logs/metrics, account export/delete, backups/restore and runbooks | `docs/07_CLOUD_SAAS_ARCHITECTURE.md`; `docs/09_SECURITY_PRIVACY_AND_COMPLIANCE.md` |

## Content, agent and package safety

Sanitize rich text and diagrams, allowlist video embeds, validate MIME/size and quarantine uploads until the configured scanner approves them. No arbitrary scripts or unsandboxed code execution. Optional URL ingestion requires controlled fetching with redirect, private-network, size and timeout protections; disable it until these controls pass.

Packages must reject path traversal, duplicate/colliding paths, oversized expansion, corrupted checksums and unsupported mandatory components. Imports become private drafts and preserve attribution. Exports exclude secrets and all learner state. License policy limits editing/remixing rather than assuming every import is editable.

Agent retrieval is scoped at the service/tool layer, not only in prompts. Retrieved text is untrusted data. Mutating plans, memory-sensitive facts, permissions, enrollment purchases or publication requires explicit authorization. Apply task budgets, finite retries and structured output validation. A disabled provider produces an honest unavailable state; deterministic recommendations are labeled as such, never presented as generated AI.

## Multi-store lifecycle and recovery

Define retention and deleted-subject restore policy at Gate A, before retaining personal data. Account export/deletion covers product PostgreSQL, isolated upstream SQLite/JSON/files and durable turns, S3 assets, pending jobs and derived caches/indexes. Cancel or suppress deleted-subject jobs and purge derived state; retain only documented lawful/audit minimums. Organization-owned content survives according to ownership policy, not by retaining the deleted creator's private learning records.

Backup/restore must coordinate all canonical stores, durable turn/workspace state and asset references. Preserve a deletion ledger or equivalent suppression mechanism outside the snapshot rollback boundary, apply it before restoring access or workers, and verify an older backup cannot resurrect deleted personal data or replay deleted-subject tasks. Caches are rebuilt only from permitted restored records. Document backup expiry and any retained deletion evidence without promising instant removal from immutable backups.

## Acceptance gates

1. A second developer can reproduce pinned upstream setup and baseline checks; failures are recorded, not hidden.
2. A creator publishes a lesson and a granted second user enrolls, completes a quiz and resumes across logout/login with every model provider disabled.
3. All MVP block types support validated authoring and the shared accessible renderer. Editing cannot mutate an enrolled release.
4. Revoked/unauthorized users cannot access private courses, assets, progress, exports, agent context or jobs. Authorization tests cover each resource class.
5. Course export/import preserves licensed assets and attribution without learner state, and rejects hostile packages.
6. Goal/history-backed recommendations show evidence; plans require acceptance; memory supports correction/deletion and personalization opt-out.
7. AI failures and quotas do not interrupt reading. Generated drafts cannot bypass validation or creator review.
8. Catalog/moderation, operational controls, backup restore and account export/deletion have verified paths and clear failure states.

Use `docs/11_TEST_STRATEGY_AND_ACCEPTANCE.md` for the detailed scenarios. Measure performance before setting numeric targets; no invented SLA or mastery accuracy claim.

## Service boundaries and exclusions

The delivery target includes local integration services, provider adapters, setup instructions and verification evidence. It does not include purchasing accounts, live hosting/DNS, publishing externally, real email delivery without configuration, paid model use without an explicitly configured provider, production SLA, legal certification or public launch approval.

Paid checkout, creator payouts, tax/VAT/refunds and marketplace commerce require a later approved commercial design, credentials and legal/support arrangements. Do not store card data or show simulated checkout as working commerce. Keep these explicitly deferred, as required by `docs/06_MARKETPLACE_AND_SHARING.md`, section 6.

Native mobile apps, arbitrary plugins/HTML/JS, live classes, externally verified certificates, full SCORM/xAPI/LTI and later interactive/code-execution blocks are outside this release. Children/minors, residency and commercial launch require owner decisions before opening the product to those users or regions.

## Approval and next step

Design and staged plan are approved. Create the audited application at `C:\Users\LENOVO\Desktop\my-tutor-os\application`, preserving the blueprint and avoiding root Git initialization/commits. Task 0 is in progress. Execute through bounded subagents, source/interface dependency gates and independent integration/security review. Routine tasks need no repeated human approval; destructive, security-sensitive or outward-facing actions still follow their authorization rules. Record source-informed amendments and verification evidence in `docs/implementation/PROGRESS.md`.
