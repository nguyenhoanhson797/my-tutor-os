# Project handoff

> **Superseded 2026-11-02.** The authoritative current status is
> `.superpowers/sdd/2026-11-01-mytutoros-ui-rebuild/handoff-2026-11-02.md` and its
> ledger `progress.md`. This file is kept for the 2026-10-31 history only; it
> predates the UI rebuild, the root git initialization, the rehearsal stack and
> the Phase 0-1 implementation. Do not act on its "Next actions" without reading
> the two files above.

Updated: 2026-10-31.

## Status

Implementation is underway. Task 0 is complete; tasks 1-8 remain in progress, not complete. Focused PostgreSQL/domain and frontend suites have successful-exit evidence as listed below. The initializer/deletion ledger are in place and MinIO round trip is verified, but full platform and safety/lifecycle gates remain open. The original workspace remains preserved; its root is not a Git repository.

The human approved building on DeepTutor, requested extensive subagent use, and explicitly approved the complete design and staged plan with "approve and start" on 2026-10-31. No repeated approval is needed between ordinary tasks; dependency gates and authorization for destructive/security-sensitive/external actions still apply.

Independent feasibility review found the design sound with no additional human decision blockers. The plan places durable product jobs/outbox in the platform foundation and covers multi-store export/deletion/backup/restore and deleted-subject suppression. This is planning review, not a runtime/security-test pass.

## Current checkpoint (2026-10-31)

- Validation: migrations 0001 to 0009 pass upgrade and full downgrade on throwaway databases. Typecheck passes. Web lint fails (176 errors). Python ruff fails (100 errors). Details: `docs/implementation/PROGRESS.md`.
- Cloud MVP: design drafted at `docs/superpowers/specs/2026-10-31-cloud-mvp-hosting-design.md`. Builder check complete. Awaiting owner approval and answers to seven go-live blockers. No plan or product build has started under it.
- Owner must also decide the lint gate and rotate the exposed provider key.

## Planning documents

- Design: `docs/superpowers/specs/2026-10-31-deeptutor-platform-design.md`.
- Plan: `docs/superpowers/plans/2026-10-31-deeptutor-platform-plan.md`.
- Execution ledger: `docs/implementation/PROGRESS.md`.
- Original requirements: `PROJECT_CHARTER.md`, `docs/01_PRODUCT_REQUIREMENTS.md`.
- Source audit guide: `docs/12_DEEPTUTOR_FORK_ASSESSMENT.md`.
- Acceptance scenarios: `docs/11_TEST_STRATEGY_AND_ACCEPTANCE.md`.

## Proposed implementation

Audited DeepTutor foundation with Next.js/FastAPI modular monolith, PostgreSQL source of truth, S3-compatible assets, queue/workers and scoped optional AI. These choices remain source-audit dependent. Local-first development for adult technical learners is a proposed default, not a final audience decision.

Scope includes authoring and all MVP blocks, immutable releases, model-independent learning/assessment/progress, private sharing and safe packages, goals/planner/memory, optional AI drafting/tutoring, curated catalog/moderation and operational/privacy controls. Paid commerce, external provisioning and public launch are not included by default.

Coordinator routing ruling: expose only authorized product entrypoint `deeptutor.platform.app:create_app`, not unsafe upstream routers. SDK execution stays worker-private. Identity/platform owns shared primitives and migration ordering starting with `platform_migrations/0001_platform`. Upstream UI route reuse may need adapter changes to preserve tenant isolation. Baseline Task 0 is now reported complete; no new user decision is needed.

## Next actions

1. Continue separately owned platform/course/learning/sharing and UI scope; do not mark focused passing tests as full-task completion.
2. Use audited official DeepTutor source at `C:\Users\LENOVO\Desktop\my-tutor-os\application`; preserve its exact commit/licenses/notices and the existing blueprint. Do not initialize/commit a root repository.
3. Close the open validation items below and resolve/assess the 46 advisories, optional parser/Manim limitations and AGPL notices.
4. Freeze shared interfaces and exact file ownership before parallel agents edit product code.
   Include platform-owned durable job/outbox contracts and Gate A retention/deleted-subject restore policy across PostgreSQL, upstream SQLite/JSON/files/durable turns, S3 assets, pending jobs and caches.
5. Deliver and verify the creator-to-second-user lesson flow with models disabled before expanding the remaining domains.

Stop for a decision if the planned source is unavailable or audited architecture differs materially. Do not silently substitute a standalone application.

## Validation and limitations

Latest coordinator-reported successful-exit evidence: identity foundation 14 PostgreSQL tests PASS; course 37 PASS; learning 27 PASS; sharing 20 PASS; catalog 4 PASS. The central direct Node/Vitest serial run exited 0 with 25 tests in 6 files passing in 92.17 seconds, recorded in `docs/implementation/VALIDATION.md`. MinIO round trip is verified. The initializer and deletion ledger are in place, but lifecycle behavior has not been verified. Planning agent has not independently rerun these checks or inferred passes from partial output.

These results do not prove final browser end-to-end acceptance, complete isolation/security, whole-web lint/type/build or multi-store lifecycle/restore. Optional parsers/Manim remain unavailable; AGPL notices need preservation/review. Review coordinator `ec9` owns `docs/implementation/VALIDATION.md` and serialized checks.

Open items:
- Whole-web typecheck and lint. Both recorded timeout with null exit code, not a pass; scoped lint exit 0 with 492 warnings does not close whole-web lint.
- Scanner configuration and verified upload scanning.
- Migrations `0008+` on the full migration chain.
- Flashcard persistence.
- Agent non-admin capability decision.
- Multi-store lifecycle export/deletion and backup/restore, including deleted-subject resurrection prevention.
- The 46 dependency advisories.

`schemas/core-schema.sql` is conceptual, not a production migration. `schemas/lesson.schema.json` needs real per-type block validation. `refs/UPSTREAM_BASELINE.md` names a planning tag but does not record an actual cloned commit SHA.

## Verified upstream audit inputs

The coordinator reports tag `v1.7.0` at commit `f9a687575f345cdc570f1031f7494a193d59b6b6`; annotated tag object `a44d28a6...` is not the commit. Root license is Apache-2.0, with three MIT component notices in `THIRD_PARTY_NOTICES`.

Python requires `>=3.11,<3.15`; Next.js is `^16.2.3`, React `^19`, and isolated Node 22 is now installed. Audited setup instructions are `npm ci --legacy-peer-deps` in web and install `requirements/full.txt` followed by `pip install -e . --no-deps` in the source environment. See the received setup results above; optional capabilities remain unverified.

Upstream uses SQLite plus JSON/files; `DATABASE_URL` does not switch it to PostgreSQL. Single-process synchronous `BookStorage` requires a serialized single-worker capability host and storage/context adapters. Product PostgreSQL remains separate. Integration should use `TurnApplicationService`/SDK facade, durable turns and `UsageTracker`, not direct `ChatOrchestrator`.

Upstream auth is off by default and first registration becomes admin; product controls need explicit bootstrap and deny-by-default authorization. Native Windows code sandboxing is best effort, so arbitrary content execution stays disabled. System Node remains 26, but isolated Node 22 is available. Linux-mode Docker server Engine 28.4 is available; real PostgreSQL suites and the MinIO round trip have successful-exit evidence.

Readiness inventory: managed Python 3.11.15 and 3.13.7, uv 0.12.15, Node 26.5.1/npm 11.17, Git 2.51, Docker 28.4 and Compose 2.39. PostgreSQL client, Redis and MinIO binaries are absent from PATH. Proposed setup is a Python 3.11 venv, isolated Node 22 and real loopback-only Compose PostgreSQL/MinIO/Redis. No SQLite fallback for product persistence is approved.

Source acquisition and Task 0 setup are reported complete. Planner worker `6b4af`, agent worker `36cdc` and catalog worker `912ba0` are active. Shell/creator/learner remain separate UI writers. The user requested LTN Haiku 5.5 agents, but spawning exposes no model parameter; no agent-model change is claimed.

Shared-context publication is blocked: installed Droid v0.185.0 interpreted `droid space doc write` as an interactive prompt and timed out. No publication success is claimed. Coordinator acknowledged the limitation; preserve local documents and use `SendMessage` without retrying or writing the read-only shared copy.

Cloud provider/region, real email/model configuration, budget, minors policy and public-launch/legal decisions remain unresolved. Local adapters must expose unavailable services honestly. No provider secrets or learner data belong in this file.

## Ownership during execution

Planning agent owns this handoff, design/plan and execution ledger. Baseline agent owns clone/source map/CONTRACTS/FILE_OWNERSHIP/ADRs; runtime agent owns tooling/Compose and isolated Node 22 outside the application while cloning proceeds. Coordinator rules on integration/interface gates. Feature workers receive separate paths after Gate A. Future updates distinguish implemented features, verified results, failures and deferred scope.
