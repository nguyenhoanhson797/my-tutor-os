Plan identity: private work record: `docs/superpowers/plans/2026-10-31-deeptutor-platform-plan.md`, approved 2026-10-31.

# Execution ledger

Updated: 2026-10-31. This ledger records delivered evidence, not estimated completion.

## Authorization and rulings

- Human chose DeepTutor foundation and requested extensive subagent execution.
- Human approved design and staged plan with "approve and start". Ordinary tasks do not need renewed human approval.
- Application directory: `C:\Users\LENOVO\Desktop\my-tutor-os\application`. Preserve the existing blueprint. No root Git initialization or commits.
- Baseline agent owns upstream clone/source audit, `CONTRACTS.md`, `FILE_OWNERSHIP.md` and ADRs. Runtime agent owns tooling/scripts/Compose and isolated Node 22 outside the app while clone is in progress. Planning agent owns this ledger, planning documents and root HANDOFF.
- Coordinator must rule on Gate A contracts/ownership/readiness before dispatching feature-owned writes. Independent integration/security review remains mandatory before completion.
- Product PostgreSQL stays separate from upstream SQLite/JSON/files. No product SQLite fallback. Single-worker upstream capability host; SDK/TurnApplicationService and UsageTracker, not direct orchestrator calls.
- Coordinator routing ruling: authorized product entrypoint is `deeptutor.platform.app:create_app`. Do not mount/expose unsafe upstream routers; SDK capability execution remains worker-private. Identity/platform owns shared primitives and migration ordering, beginning with `platform_migrations/0001_platform`. Route reuse may require UI adapter changes; protecting the tenant boundary takes precedence. This ruling needs no new user decision; baseline Task 0 is now reported complete.
- User requested LTN Haiku 5.5 agents. Agent spawning has no model parameter, so no model change is claimed. Continue separate feature-owned writers; shell, creator and learner UI scopes remain independently owned.
- Destructive, security-sensitive and outward-facing actions still require applicable authorization. No live deployment, paid commerce or external provisioning is implied.

## Task states

| Task | State | Owner / evidence required |
|---|---|---|
| 0: Foundation acquisition, runtime baseline and contracts | completed | Coordinator reports setup complete; 43 upstream Python checks pass, Node 22/npm install and pip check drift initialization pass; limitations below |
| 1: Identity, tenancy, assets, durable jobs/outbox | in_progress | Foundation 14 PostgreSQL tests PASS; remaining foundation/runtime scope not complete |
| 2: Courses, editor and typed renderer | in_progress | Course 37 tests PASS; UI/full scope ongoing |
| 3: Deterministic learner slice | in_progress | Learning 27 tests PASS; flashcard persistence and complete Gate B browser journey open |
| 4: Sharing, organizations and safe packages | in_progress | Sharing 20 tests PASS; full scope and integration ongoing |
| 5: Evidence, planner and memory | in_progress | Active worker `6b4af`; no completed checks reported yet |
| 6: Audited AI integration and consumers | in_progress | Active worker `36cdc`; no completed checks reported yet |
| 7: Curated catalog, moderation and administration | in_progress | Catalog 4 tests PASS; complete catalog/admin scope not yet verified |
| 8: Operations, multi-store lifecycle and independent review | in_progress | Initializer and deletion ledger in place; lifecycle backup/restore not verified; `ec9` owns `VALIDATION.md` |

## Evidence received

- Upstream audit through coordinator verified `v1.7.0` commit `f9a687575f345cdc570f1031f7494a193d59b6b6`. Annotated tag object `a44d28a6...` is not this commit. Root license is Apache-2.0; three third-party component notices are MIT.
- Source runtime constraints: Python `>=3.11,<3.15`, Next.js `^16.2.3`, React `^19`; Node 22 LTS recommended. Documented setup uses web `npm ci --legacy-peer-deps`, source `requirements/full.txt` then `pip install -e . --no-deps`. These are not passing install/test results.
- Readiness audit reported managed Python 3.11.15/3.13.7, uv 0.12.15, Node 26.5.1/npm 11.17, Git 2.51, Docker 28.4/Compose 2.39. Docker daemon unavailable at audit time; PostgreSQL/Redis/MinIO binaries absent PATH. Runtime work must record updated results.
- Coordinator runtime update: `docker desktop start` succeeded; Docker server Engine 28.4 is available in Linux mode. PostgreSQL/Redis/MinIO application-service health is not yet reported. Portable Node 22.23.4 extraction is pending.
- Coordinator baseline update: official source acquired at the approved application path and SHA branch established. Baseline agent retains ownership of checkout/source-map evidence; Gate A remains pending.
- Identity worker `082b1056` is preparing Task 1 pending Gate A. UI workers `ce0df91f` and `4c9a4f43` are ready. Preparation is not feature completion or permission to bypass frozen interfaces.
- Source risks: auth off/first-registrant admin, synchronous BookStorage, native Windows sandbox best effort. Product deny-by-default bootstrap, serialized private workspaces and disabled arbitrary execution are required.
- Independent feasibility review found design sound, no additional human blockers. Review amendments moved foundational durable jobs/outbox to Task 1 and required multi-store lifecycle plus rollback-resistant deleted-subject suppression. This review did not verify runtime/security behavior.

### Latest coordinator-reported validation

This checkpoint supersedes earlier pending setup statuses above; historical readiness notes remain for traceability. Results are received from the coordinator, not rerun by the planning agent.

- Task 0 setup complete: 43 upstream Python checks passed. Node 22 setup and npm installation completed with 989 packages. Pip check drift initialization passed. Optional parsers and Manim remain unavailable; do not claim their capabilities verified.
- Dependency audit reports 46 advisories, unresolved. Count alone does not establish exploitability or a clean security result; remediation/review remains outstanding.
- Latest successful-exit evidence reported by coordinator: identity foundation 14 PostgreSQL tests PASS; course 37 PASS; learning 27 PASS; sharing 20 PASS; catalog 4 PASS. These are focused suite results, not whole-task completion. Planning agent has not independently rerun them or invented missing command/log details.
- Central frontend: direct Node/Vitest serial command recorded in `docs/implementation/VALIDATION.md` exited 0, with 25 tests across 6 files passing in 92.17 seconds. Do not reinterpret this as browser end-to-end acceptance or lint/type/build completion.
- Review coordinator `ec9` owns `docs/implementation/VALIDATION.md` and serial lint/type/build execution; report outcomes there, avoid competing writes/runs.
- MinIO round trip is verified by coordinator-reported successful-exit evidence. Earlier pending asset-store readiness is superseded; this does not verify scanner policy or resolve licensing review. Preserve/review AGPL notices.
- Initializer and deletion ledger are in place. Their presence is not a successful lifecycle backup/restore test.

## Gates and outstanding checks

- Task 0 is complete by coordinator ruling; feature implementation has advanced using separate owned paths. Audit advisories and unavailable optional tools remain explicit limitations rather than silently waived acceptance.
- Gates B-D and final safety/operations gate remain open. Focused PostgreSQL/package/frontend checks above do not establish the entire browser journey, all resource-class isolation, live-provider behavior, multi-store restore or account lifecycle completion.
- Review evidence will be appended with scope, command/check, outcome, owner and unresolved findings. Mark tasks completed only after required checks and dependencies pass.

### Open items at this checkpoint

- Whole-web typecheck: central review records timeout, exit code null/TIMEOUT, not a pass; retry outcome not yet confirmed.
- Whole-web lint: central review records timeout, exit code null/TIMEOUT, not a pass. Scoped platform lint exited 0 with 492 warnings, which does not close whole-web lint.
- Scanner configuration and verified upload scanning remain open.
- Migrations `0008+` must pass on the full migration chain; narrow earlier migration evidence does not close this gate.
- Flashcard learner-state persistence remains open.
- Agent non-admin capability decision remains open; do not imply unprivileged capability access is approved or verified.
- Multi-store lifecycle deletion/export and backup/restore remain unverified despite initializer/deletion-ledger code being present.
- The 46 dependency advisories remain unresolved.

## Checkpoint 2026-10-31: validation and cloud MVP design

Verified by the validation agent, with logs under `runtime\logs\` and a dated section in `VALIDATION.md`:

- Migrations 0001 to 0009: upgrade to head and full downgrade to base pass on throwaway databases, which were dropped. Data survival and re-upgrade are not tested.
- Web typecheck: exit 0, 0 diagnostics.
- Web lint: exit 1, 176 errors and 655 warnings. The earlier "six errors" figure came from scoped runs only.
- Python ruff: check exit 1 (100 errors), format check exit 1 (63 files). Ran on ruff 0.15.7; CI pins 0.16.0.
- Not run: lint-imports, `scripts/check_architecture.py`, web and Python tests, production build.

Cloud MVP design: private work record: `docs/superpowers/specs/2026-10-31-cloud-mvp-hosting-design.md`. Status: draft, builder check complete, awaiting owner approval. No implementation plan or product build has started under it.

Open owner decisions: seven go-live blockers (domain, SMTP provider, Google OAuth client, server size, MinIO license, backup destination, SSH holder), approval of the design, lint gate before deploy, and rotation of the exposed provider key.

## Cloud MVP workstream closeout (2026-10-31)

Web (`application/web`), closed:
- Upstream audit (`UPSTREAM_CALLS.md`) and product-only switch. Non-product pages return 404, `/` redirects to `/learn`.
- Sign-in, sign-up, verify-email, and invite screens, with tests.
- Lint: 0 errors (from 176). 668 warnings remain, mostly untranslated UI text. Warnings are tracked, not fixed in this plan.
- Typecheck now uses the same Next type includes as the build, so it is a real gate.
- Gates pass: lint, typecheck, contracts:check, test:node (1311), test:unit (207 files, 1051 tests), product-only build (63 of 63 pages).
- Known risk: `settings-unified-draft` language test can stall intermittently under host load. It passes alone and in recent full runs. Root cause not found. Test unchanged, no timeout raised. Revisit if it fails in CI.

Backend (`application/deeptutor/platform`), closed:
- Rate limits, verification gate, Google sign-in, Turnstile challenge, migrations 0010 and 0011, course invites, invite email through the outbox with no plaintext token stored, asset quarantine.
- Architecture fix: the composition root is `deeptutor.app.platform_agent:create_app`. The gateway takes an injected turn-host factory and fails closed without one.
- Gates pass: whole-tree `ruff check .` and `ruff format --check .` exit 0. lint-imports and check_architecture.py exit 0. Affected test set 100 passed.
- Config: `config.py` (92 lines) and `app.py` (192 lines) are untracked. Their ownership is recorded here, not in git.

Deploy (`deploy/`), closed except as noted:
- Images built for API, web, and MinIO (IDs in `deploy/IMAGES.md`).
- Compose and Caddy: only Caddy publishes host ports. Product-only routes verified through Caddy.
- Clean-state rehearsal (rehearsal-4) passes. Backup and restore pass on a clean-run backup set.
- Backup gate closed on nine consecutive passing prune runs. The original `rclone rmdirs` failure has no root cause. If it recurs, the gate reopens (runbook section 11).

Still open before any public URL:
- Owner go-live items: domain, SMTP provider, Google OAuth client, Turnstile keys, server provider and size, MinIO AGPL legal sign-off, off-server backup destination, SSH holder.
- Second-machine restore rehearsal.
- Independent security review of the auth, invite, and upload paths.
- Full journey with models off: sign up, verify, create course, invite, accept, quiz, reload.
- Shared folder copy of the runbook (the publish CLI has been failing; the local runbook is the record).
- Decision on committing. Nothing is committed.

## Shared context

Publication attempted with `droid space doc write` using the approved ledger as input. Installed `C:\Users\LENOVO\bin\droid.exe` v0.185.0 treated the arguments as an interactive prompt and timed out, rather than returning a space publication result. Shared publication is unconfirmed and blocked by this CLI limitation. Coordinator acknowledged the limitation and instructed no retry. Do not write the read-only space copy or bypass it with another store. Local planning/ledger files and coordinator `SendMessage` updates are authoritative coordination until supported publication is available.
