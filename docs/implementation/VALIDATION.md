# Central validation and independent integration review

Updated: 2026-10-31. Owner: independent centralized reviewer. Checks are serialized; no product code edits by reviewer. This is an evolving evidence log, not a completion claim.

## Frontend checks

Runtime: audited portable Node 22.23.4 at `runtime/tools/node-v22.23.4-win-x64/node.exe`. Working directory: `application/web`.

1. `runtime/Invoke-Npm.ps1 run test:unit -- features/platform --maxWorkers=1`: exit 1, no test files matched. Tests live under `web/tests`, not feature directories. Wrapper did not preserve the maxWorkers argument in the emitted npm command.
2. Direct Node executable with `node_modules/vitest/vitest.mjs run tests/platform tests/platform-client.spec.ts tests/platform-creator.spec.ts tests/platform-creator-ui.spec.tsx tests/platform-shell.spec.tsx --maxWorkers=1`: exit 0, six files and 25 tests passed, Vitest duration 92.17s. Includes renderer, learner, shell, creator UI and client suites.
3. `runtime/Invoke-Npm.ps1 run typecheck`: timeout at configured 180s, exit code null/TIMEOUT. No TypeScript diagnostics emitted before termination. Not a pass.
4. `runtime/Invoke-Npm.ps1 run lint`: timeout at configured 300s, exit code null/TIMEOUT. Only warning: Babel deoptimized generated `web/contracts/generated/api.ts` larger than 500KB. Not a pass.
5. Direct Node executable with `node_modules/eslint/bin/eslint.js features/platform "app/(platform)"`: exit 0, zero errors and 492 warnings. Warnings primarily literal UI text under the upstream i18n rule, plus image optimization. Scoped lint passes; this does not establish whole-web lint success.
6. `runtime/Invoke-Npm.ps1 run typecheck` retry with configured 600s bound: exit 0, Script elapsed 433.4s. Whole frontend typecheck passed at that snapshot.
7. Direct Node executable with `node_modules/eslint/bin/eslint.js features/platform/catalog features/platform/admin "app/(platform)/explore" "app/(platform)/platform-admin"`: exit 0, zero errors and 70 i18n warnings.
8. Direct Node executable with `node_modules/vitest/vitest.mjs run tests/platform-catalog.spec.tsx --maxWorkers=1`: exit 0, one file and two tests passed, Vitest duration 12.51s. Uses the existing root configuration; no catalog-specific config exists and its tests reside under `web/tests`.

## Final requested serial sweep (900-second bound per command)

All commands ran from `application/web` with portable Node 22.23.4. No commands overlapped.

| Check | Command arguments | Result |
|---|---|---|
| Root platform tests | `node_modules/vitest/vitest.mjs run tests/platform tests/platform-client.spec.ts tests/platform-creator.spec.ts tests/platform-creator-ui.spec.tsx tests/platform-shell.spec.tsx tests/platform-catalog.spec.tsx --maxWorkers=1` | Exit 0; 7 files, 29 tests passed; Vitest 58.85s |
| Feature-local planner tests | `node_modules/vitest/vitest.mjs run --config features/platform/planner/vitest.config.mts --maxWorkers=1` | Exit 0; 1 file, 2 tests passed; Vitest 7.86s |
| Scoped product ESLint | `node_modules/eslint/bin/eslint.js features/platform "app/(platform)"` | Exit 0; 0 errors, 497 warnings; Script 35.1s |
| Whole typecheck | `runtime/Invoke-Npm.ps1 run typecheck` | Exit 0; no diagnostics; Script 304.2s |
| Whole lint | `runtime/Invoke-Npm.ps1 run lint` | Exit 1; 176 errors, 655 warnings (831 total); Script 263.1s |

No command in this sweep timed out. Earlier 180s typecheck and 300s lint TIMEOUT results remain recorded above and are not passes. Total fresh platform tests: 31. Learner10, shell10 and creator7 match owner reports; catalog2 and planner2 complete the total. Root config excludes feature-local planner specs, so its inherited dedicated config was invoked separately without changing shared configuration.

Whole lint is a failing gate. Tail diagnostics include upstream `features/settings/sections/WorkspaceSettingsSection.tsx:116`, `hooks/useKnowledgeBases.ts:157`, `hooks/useMcpServers.ts:70` (react-hooks/set-state-in-effect) and `hooks/useVoiceRecorder.ts:22` (react-hooks/refs). Product scoped lint reports no errors. No blanket assertion that every whole-lint finding is pre-existing is made without full baseline comparison.

No checks running. Completion message to coordinator failed with `Session not found`; evidence is persisted here and summarized in the reviewer response.

## Integration review findings

- Fixed: `application/deeptutor/platform/courses/router.py`, `register()`, now supplies `asset_release_resolvers={"course": service.course_asset_release_ids}`. Publication binds assets to the course; cross-tenant delivery uses this mapping to locate a granted immutable release. Coordinator reports the course owner real-PostgreSQL suite passed 37 tests, including older pinned-release assets, learner-visible assets, instructor-only asset denial and immediate denial after grant revocation. Reviewer inspected registration; the 37-test result is owner-reported, not independently rerun.
- Confirmed: product `app.py` mounts only product routers, not unguarded upstream APIs. At inspection, planner/catalog/operations registration was still pending active implementation.

## Remaining gates

- Whole frontend typecheck passed. Whole frontend lint completed with exit 1 (176 errors, 655 warnings); scoped product lint completed with zero errors.
- Frontend build deferred until feature writers and generated-output ownership are stable.
- Live creator-to-second-user journey awaits stable wiring, migrations and services.
- Backend narrow passes reported by coordinator are not represented as reviewer-executed checks.

## 2026-10-31 verification run: whole-project lint, typecheck, migration chain 0001 to 0009

Scope: whole-project lint and typecheck, plus a smoke test of the full migration chain on a throwaway PostgreSQL database. No product code was edited. No git write commands were run. Connection values were read from `runtime/platform.env` and never printed.

Where the scripts are: `application/` has no root `package.json`. The web package (`application/web/package.json`) defines `lint` (`eslint .`) and `typecheck` (`node ./scripts/typecheck.mjs`, which runs `tsc --noEmit` on an isolated tsconfig). CI (`application/.github/workflows/tests.yml`, `lint` job) also runs `ruff check .`, `ruff format --check .`, `lint-imports` and `python scripts/check_architecture.py`. The first two were run here. The last two were not run.

### Task 1a: web lint

- Command: `runtime/Invoke-Npm.ps1 run lint` (cwd `application/web`), run in the foreground.
- Exit code: 1.
- Result: 831 problems, 176 errors, 655 warnings.
- Error messages: 139 "Calling setState synchronously within an effect" (react-hooks/set-state-in-effect), 21 "Cannot access refs during render", 8 "Compilation Skipped: Existing memoization could not be preserved", 3 "Cannot access variable before it is declared", 2 "Cannot call impure function during render", 2 "This value cannot be modified", 1 "Cannot create components during render".
- Warnings: 636 `i18n/no-literal-ui-text`, 9 `@next/next/no-img-element`, 5 `react-hooks/exhaustive-deps`. The other 5 warnings were not broken down.
- First errors: `application/web/app/(admin)/admin/users/page.tsx:274:7` and `:281:5` (set-state-in-effect); `application/web/app/(workspace)/co-writer/page.tsx:168:10` (set-state-in-effect).
- Log: `runtime/logs/web-lint-rerun-20261031-122400.log` (exit file alongside it).
- Caveat: an earlier background lint job (started 12:18, log `runtime/logs/web-lint-20261031-121801.log`) wrote no exit code and only a header. A separate `npm run lint` process (PID 4036, started 12:21:44, parent not identified) was still alive at 12:23 with almost no CPU use. It was not stopped and has since exited. Its output is not the basis of this entry.

### Task 1b: web typecheck

- Command: `runtime/Invoke-Npm.ps1 run typecheck` (cwd `application/web`), run as a background job.
- Exit code: 0.
- Result: no diagnostics. Errors: 0. Warnings: 0.
- Log: `runtime/logs/web-typecheck-20261031-121801.log` (header only); exit file `runtime/logs/web-typecheck-20261031-121801.exit` reads `EXIT_CODE=0`.

### Task 1c: Python ruff (CI lint gate, run in addition)

- Commands: `application/.venv/Scripts/ruff.exe check .` and `ruff format --check .` (cwd `application`). Ruff 0.15.7 is installed locally; CI pins 0.16.0, so results may differ.
- `ruff check .`: exit 1, 100 errors. 67 I001 (import order, auto-fixable), 30 E702 (multiple statements on one line), 3 F401 (unused import). First errors: `deeptutor/platform/admin/router.py:1:1` (I001), `deeptutor/platform/agent/gateway.py:25:27` (E702), `deeptutor/platform/agent/tasks.py:2:18` (F401 `uuid.UUID`).
- `ruff format --check .`: exit 1, 63 files would be reformatted, 2183 already formatted. Examples: `deeptutor/platform/agent/policy.py`, `platform_migrations/versions/0002_courses.py`.
- Log: `runtime/logs/ruff-20261031-121801.log` (ANSI-stripped copy in `runtime/logs/ruff-20261031-121801.plain.txt`). The wrapper ended with `exit 0`, so the real codes are in the log lines `RUFF_CHECK_EXIT=1` and `RUFF_FORMAT_EXIT=1`.

### Task 2: migration chain smoke test

- Source: the URL in `runtime/platform.env` points at the `my_tutor_os` database on 127.0.0.1:55432 (checked, not printed). PostgreSQL container: healthy (`runtime/Invoke-Compose.ps1 ps`, read-only). No Docker services were started or stopped.
- Method: create a throwaway database with `Invoke-Compose.ps1 exec -T postgres createdb -U tutor <name>`, then run `python -m alembic -c alembic.ini` from `application` with `PLATFORM_DATABASE_URL` overridden in that process only. Afterwards, drop only that database.
- Heads: single head, `0009_learning_practice`.
- Run 1, `mt_migrate_check_20261031_121801`: `upgrade head` exit 0, nine `downgrade -1` steps exit 0, `current` at base exit 0, `dropdb` exit 0. Revisions were not printed between steps, because `alembic.ini` has no logging config. Log: `runtime/logs/migrate-check-20261031-121801.log`.
- Run 2, `mt_migrate_check_20261031_122600` (with a `current` check after each step):

| Step | Command | Exit | Revision after step |
|---|---|---|---|
| 0 | `upgrade head` | 0 | `0009_learning_practice` |
| 1 | `downgrade -1` | 0 | `0008_operations` |
| 2 | `downgrade -1` | 0 | `0007_catalog` |
| 3 | `downgrade -1` | 0 | `0006_agent` |
| 4 | `downgrade -1` | 0 | `0005_planner` |
| 5 | `downgrade -1` | 0 | `0004_sharing` |
| 6 | `downgrade -1` | 0 | `0003_learning` |
| 7 | `downgrade -1` | 0 | `0002_courses` |
| 8 | `downgrade -1` | 0 | `0001_platform` |
| 9 | `downgrade -1` | 0 | base (empty) |

  Log: `runtime/logs/migrate-check-20261031_122600.log`.
- Cleanup: both throwaway databases were dropped (`dropdb` exit 0 for each). A catalog query returned no `mt_migrate_check_%` databases. `my_tutor_os` and `my_tutor_os_test` were not touched.
- Not checked: data preservation across migrations, `upgrade` again after `downgrade`, and migration behavior on the real `my_tutor_os` database.

### Not run

- `lint-imports` and `python scripts/check_architecture.py` (CI lint job).
- Web unit, Node, and Playwright tests, and `npm run build`.
- Python test suite.

The migration runner script is at `%LOCALAPPDATA%\Temp\mt_migrate_check.ps1`, outside the project. It holds no secrets.
