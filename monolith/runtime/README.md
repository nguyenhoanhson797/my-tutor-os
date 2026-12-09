# Isolated local runtime

This folder owns developer tooling and local infrastructure, not MyTutorOS's private SQLite/files or product migrations. Product persistence uses real PostgreSQL. No cloud provisioning, paid models, external email or public deployment is configured.

## Run everything with one command

After the one-time setup below, start, inspect and stop the whole local product with:

```powershell
pwsh monolith/runtime/mtos.ps1 start    # add -NoBrowser to skip opening the browser
pwsh monolith/runtime/mtos.ps1 restart  # reload only the API and worker on current code
pwsh monolith/runtime/mtos.ps1 status   # read-only: checks ports and platform.env variable names
pwsh monolith/runtime/mtos.ps1 stop
pwsh monolith/runtime/mtos.ps1 reset -DeleteLocalData   # deletes this stack's local data, then starts empty (see "Reset local data")
```

`start` is idempotent: anything already listening or running is left alone. That is
also why it cannot pick up new backend code while the API or worker is up — after a
pull that changes backend files, run `restart`. It stops those two processes, starts
them again on the checked-out code and waits until `/api/v1/agent/status` answers;
Docker, Postgres, Redis, Mailpit and the web dev server keep running. If the API or
worker is older than the newest commit, `start` prints a warning with the command to
use. It first checks that `platform.env` exists and holds `PLATFORM_AGENT_ENABLED` and `PLATFORM_AGENT_KEY_ENCRYPTION_KEY` (it stops with the missing names if not, and notes any missing `LANGFUSE_ENABLED`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_HOST`). Then:

1. Docker: starts Docker Desktop if the engine is down and waits for it.
2. `postgres`, `redis`, `mailpit` via Compose, waiting until healthy; `minio` too when
   `platform.env` configures an S3 endpoint, because that is where uploads are stored. Every
   Compose host port mtos starts (MinIO included) falls back to a bindable one when Windows
   excludes the configured port, and the API and worker receive that port without editing
   `platform.env`. `status` shows MinIO and ClamAV, and `start` prints the ClamAV command when
   scans would otherwise wait forever.
3. Alembic migrations (`upgrade head`).
4. API (`Start-PlatformApi.ps1`), waiting for port 58000.
5. Worker (`Start-PlatformWorker.ps1`), the platform worker started with the agent gateway.
6. Web (`Start-PlatformWeb.ps1`), waiting for port 53000, then opens the browser.

| Service | Port |
| --- | --- |
| Web | 53000 |
| API | 58000 |
| Mailpit inbox | 58025 |
| PostgreSQL | 55432 |
| Redis | 56379 |
| MinIO (uploads, when configured) | 59300, or the fallback `status` prints |

Open `http://127.0.0.1:53000/settings/ai-models` (Settings -> AI & Models) and save the provider key there; it is not read from `platform.env`. The old `/settings/agent` link redirects there. Logs go to ignored `monolith/runtime/logs/` (`mtos-api`, `mtos-worker`, `mtos-web`, each `.log` and `.err`). `status` and every message print variable names only, never values from `platform.env`.

Why not start the pieces by hand: the worker must run with the agent gateway (`Run-PlatformWorker.py`), otherwise agent jobs are queued and never executed; the web dev server must run with `--webpack`, because the default Turbopack dev server crashes under Next 16. `Start-PlatformWeb.ps1` now passes it.

`stop` ends only the node and python processes whose command line or executable is under this checkout, then runs Compose `stop` for this Compose project. Volumes, Docker Desktop and WSL are left alone; `reset -DeleteLocalData` is the one command that removes the local data volumes.

## Pre-merge check (`check-pr`)

GitHub Actions stay off (billing). The pre-merge gate is this local check. The CTO bot runs it on every PR. **PRs merge only after `check-pr` passes on the PR's current head.** Run it from the main checkout so the gate script itself is the trusted main copy:

```powershell
pwsh monolith/runtime/mtos.ps1 check-pr 107                              # fast gate for PR #107 (~10 min)
pwsh monolith/runtime/mtos.ps1 check-pr 107 -Tier full                   # the whole gate for one PR
pwsh monolith/runtime/mtos.ps1 check-pr 107 -ExpectSha 3c235cd -Postgres -Comment
pwsh monolith/runtime/check-pr.ps1 -Ref main                             # a branch: full gate, CI backend scope, nothing posted
pwsh monolith/runtime/check-pr.ps1 -Ref main -PytestPath monolith/application/tests   # the whole backend tree (hours)
```

- **Tier.** `-Tier fast|full|auto`; `auto` is the default and means **fast for `-Number`, full for `-Ref`**. The fast tier is the pull-request gate and targets about ten minutes: the cheap structural checks, an incremental typecheck, ESLint on the changed files only, `vitest --changed` against the PR base (only the specs the diff can reach), and the backend's `ruff`, `alembic` and offline `pytest` on CI's `tests/platform` scope. It never runs `next build`, `perf:check` or the full suite. The full tier is the gate described below and runs on a train branch, on `main` after each merge (one at a time, latest main) and before a release tag, where a change far from the touched files must still be caught. `-Tier fast` on a ref is allowed for a quick look; `-Tier full` on a PR is allowed before a risky merge.

- **Head.** It fetches `refs/pull/<n>/head` into `refs/pr-check/pull/<n>` (forks work) and checks the head out detached in `D:/temp/pr-check`, outside every checkout. `-ExpectSha` (full or short) refuses to run if the PR head is not that commit, and the run refuses if the head moves while it fetches. Each run unlinks the web and desktop `node_modules` junctions, then runs `git clean -ffdx -e monolith/application/web/node_modules` in that worktree, so no ignored files leak between PRs while the caches (below) are never touched.
- **Scope.** The PR diff against its base decides which half runs. A diff with no path under `monolith/application/web`, `monolith/desktop`, `desktop` or the web lockfile skips every web step; a diff that is only web or static (the `docs/` tree, any `.md`, or the top-level `landing/` site) skips every backend step. A diff with any path under `desktop/` also runs the desktop steps below: `desktop/` is both the Electron app and an input to the packaged web build, and the web steps alone never load its suite or its staging script. Each skipped step prints `SKIPPED (no changes in web|backend|desktop)` and does not fail the run. An empty or unreadable diff runs every step, so a bad base can never make the gate greener. `landing/` is plain HTML/CSS and is static today; if it ever becomes part of a build, re-classify it in `check-pr-decisions.ps1` rather than widening the no-step class.
- **Steps.** Each step runs one command, writes its output to a log, and gets PASS, FAIL, TIMEOUT or INTERRUPTED (see below) with its duration. A step whose prerequisite failed is reported as SKIP, which counts as not passed; a deliberate scope skip is also SKIP but does not.
  - *Backend*, with the CI environment block from `ci.yml`: Python 3.13 venv installed from the PR's `requirements/` (`full.txt`, `platform.txt`, `platform-dev.txt`, pytest); `ruff check` and `ruff format --check` on the CI lint paths (ruff 0.16.0 as pinned; pre-commit runs the same formatter); `alembic heads` must show exactly one head; `pytest` over `-PytestPath` with `-m "not integration and not redis_integration"`, so no database and no Redis are used. In both tiers the default is CI's backend scope, `monolith/application/tests/platform`; the whole tree (`monolith/application/tests`) is I/O-bound on this host (its SQLite fixtures fsync on a loaded disk; the observed rate extrapolates to about eight hours), so it runs only when a caller names it, and a run that started it by accident cost an hour twice in one day. Naming any other path wins too, and the summary states the scope. `PYTHONPATH` points at the worktree, and an import step confirms that `mytutoros` resolves to the worktree rather than to the owner's checkout. Every backend step runs under its own deadline, a `-…TimeoutSeconds` parameter from 1 to 3600: `-ImportCheckTimeoutSeconds` (300), `-InstallTimeoutSeconds` (1800, for the venv and the pins together), `-RuffTimeoutSeconds` (300), `-AlembicTimeoutSeconds` (300), `-OfflinePytestTimeoutSeconds` (2700) and `-PostgresPytestTimeoutSeconds` (3600, the maximum, because the step now selects about 750 tests). A step past its deadline has its whole process tree killed, not only its own command (the venv's `python.exe` is a launcher, and the pytest workers run below it). Its row says **TIMEOUT** with the deadline and the time it ran, and the run goes on. A pytest step is judged by its JUnit report, and the counts come from the report's suite attributes, the numbers pytest prints. A step that exits non-zero, or is killed at its deadline, with a complete report that holds at least one test and names no failure, is **INTERRUPTED**, and its note carries the counts, for example `JUnit 149 passed, 0 failed, 4 skipped; process exited with code 1 after the tests finished` or `JUnit 149 passed, 0 failed, 4 skipped; killed at the 3600s deadline after the tests finished`. A killed step with no complete clean report stays **TIMEOUT**. Neither status is a pass or a failure. A report that names a failure stays FAIL.
  - *Web*, the commands of `npm run check` in `monolith/application/web`, one step each: `npm ci --legacy-peer-deps`, `tokens:check`, `contracts:check`, `architecture:check`, `boundaries:check`, `size:check`, `typecheck`, `test:node`, `test:unit`, `lint`, `i18n:parity`, `i18n:audit`, `build`, and `perf:check` after a passing build. They run through the portable Node 22.23.4 and `Invoke-Npm.ps1` in the main checkout's `monolith/runtime/tools`. In the fast tier the list is `tokens:check`, `contracts:check`, `architecture:check`, `boundaries:check`, `size:check`, `test:node`, `typecheck` (incremental, see the cache below), ESLint over the changed web files (run directly with Node, not through a new npm script, because the PR tree may predate this change), `i18n:parity`, `i18n:audit`, and `test:unit` with `--changed=<base sha>`; `build` and `perf:check` are absent and the summary says so. `test:unit` picks its worker count from free RAM at the start (about 1.4 GB per worker, at most 4, and never 1: a full-suite run at one worker does not reach a verdict on this host, so the floor is 2), and the fast tier runs the memory-light steps in one wave and typecheck + changed lint in a second, with vitest alone last; when free RAM is too low for two steps the same steps run sequentially.
  - *Desktop*, in both tiers, when the diff touches `desktop/`: `npm ci --legacy-peer-deps --ignore-scripts` from `desktop/package-lock.json` (cached like the web tree; the postinstall scripts are skipped because electron's would download a ~100 MB binary no test uses), a `prepare-runtime` check (`node --check`, then a side-effect-free import that names the staging helpers it loaded; a head cut before the import guard existed is parsed only, and a head that drops the guard once its base has it fails), and `node --test "tests/*.test.js"` over `desktop/tests` (90 tests, about 35 s once the locked tree is cached). It runs no runtime build and no packaging. Before this, `desktop/` was classified only as web, so a desktop-only PR ran eleven web steps and no desktop step and a desktop test or staging-script regression merged on a PASS (PR #244).
  - *`-Postgres`*: runs the database tests against throwaway PostgreSQL and Redis containers (below): the `postgres`-marked ones, derived at collection from the `pg_factory`/`planner_db` fixtures, and the `integration`-marked ones. The old `integration`-only filter silently deselected about 600 unmarked database tests in 39 files, the lesson-thread suite among them, although CI runs them. That is why its deadline is `-PostgresPytestTimeoutSeconds` 3600 (the maximum) instead of 2700: the 9:14 measurement was for 150 tests and this step now selects about 750. The database is disposable and tuned for this host: 3 GB tmpfs data directory, durability off, WAL capped at 256 MB, idle transactions killed after 60 s. The full tier always runs it. The fast tier runs it only when the diff touches migrations, models, repositories or db/session code; the classifier is `Test-DatabasePath` in `check-pr-decisions.ps1` and the summary names the paths that triggered it, or says `SKIPPED (fast tier: ...)` when it did not.
- **No silent spec drops.** The vitest step first asks vitest what it selected (`vitest list --filesOnly --json`, with `--changed=<base sha>` in the fast tier), writes every selected spec and the count to `web-vitest.log`, then runs the tests and compares the JUnit suite names with that selection. A selected spec that produced no suite fails the step and the note names it. An **empty** selection is not a pass in the fast tier either: when the diff changes web source, the step runs the specs the diff names instead, and fails when the diff names no spec at all. That case is real — vitest builds `--changed` from `git diff <base>...HEAD` and reports a base it cannot diff as "nothing changed", so a rewritten `main` used to turn a green gate out of an empty selection. The base commit is now resolved in the worktree before the run, and the log says when it is not. Any `Unhandled Errors` in the run also fails the step, whether or not every file ran. A worker start-up timeout (`Failed to start forks worker`, `Timeout waiting for worker to respond`) retries once with only the files that did not start, and fails if any are still missing; the retry is logged in the same file. A retry that starts every missing file and exits clean passes the step even though the first run exited nonzero; a retry that still drops a file, or exits nonzero itself, fails it. The full tier runs the same guard. This is what stops a dropped worker from turning into a green gate. **Both the run and its retry are bounded** by `-RunTimeoutSeconds` (default `1800`, 30 minutes). The run is the expensive call and it has deadlocked here too: PR #288's fast-tier gate lost two of three worker processes to low free RAM, the surviving parent went to 0.3-0.6 CPU-seconds per minute with no output and no exit, and with no deadline the step held `D:/temp/pr-check-env/check-pr.lock` until a person killed it. A run killed at that deadline is reported as a **TIMEOUT** row, not FAIL - the machine running out of memory is not evidence that the PR broke a test - and the note says how many spec files had produced a JUnit suite before the kill, as partial evidence. The default is 30 minutes because the slowest vitest run measured here is the web suite at 2 workers at 6:15 (the full 173-file suite at 3 workers took 514 s; the 1,225-test offline pytest tree 2:17); five times the slowest observed run separates "slow" from "deadlocked". The pytest steps have their own deadlines, listed above.
- **Failing tests.** Read from JUnit XML written by pytest and vitest, so the summary lists the failing test names, not only exit codes.
- **Output.** A run folder `D:/temp/pr-check-reports/<pr-or-ref>-<sha12>-<time>/` holds `summary.md`, one log per step and the JUnit files. The console prints the summary path. `-Comment` posts `summary.md` with `gh pr comment --body-file`. The summary holds no machine paths and no secret values.
- **Exit codes.** `0` every step passed or was a deliberate scope skip (a skip is not a failure). `1` FAIL: a step failed, or was skipped because a prerequisite failed. Or INCOMPLETE: no step failed, but a step was killed at its deadline (`TIMEOUT`) or stopped after its tests (`INTERRUPTED`), so the run has no verdict and cannot pass; the verdict line names the step. `2` the check could not run (bad arguments, unknown PR, head moved, worktree refused, another run holds `D:/temp/pr-check-env/check-pr.lock`).
- **Venv cache.** The Python venv is `D:/temp/gate-env/py313-<hash>`, where the hash covers every file under `requirements/`. Identical requirements reuse it, and a changed pin gets a new venv. The requirements are installed with `uv pip install` when `uv` is on PATH (several times faster on a loaded disk), otherwise with pip. A venv whose install did not finish has no ready marker, so the next run completes it in place.
- **node_modules cache.** `-EnvRoot` defaults to `D:/temp/gate-env` (item 154; on the worktree's drive since item 225, and the gate refuses a cross-drive pair at startup): agent workspaces junction their own node_modules into the shared `D:/temp/pr-check-env`, so the gate no longer uses that cache. The web tree is `D:/temp/gate-env/web-<hash>/node_modules`, where the hash covers `monolith/application/web/package-lock.json`. The desktop suite's tree is `D:/temp/gate-env/desktop-<hash>/node_modules`, keyed the same way by `desktop/package-lock.json` and installed with `--ignore-scripts`. The inner directory must literally be named `node_modules`: Node resolves a junction to its real path, and its walk-up only finds hoisted siblings there. A hit links it into the worktree as `node_modules` and the step reports `cached, key <hash>`; a miss runs `npm ci` exactly as before, then moves the fresh tree into the cache (a same-volume rename on `D:/temp`) and links it back. An existing cache from the first, flat layout (`web-node_modules-<hash>`) is migrated by renaming every entry into the inner `node_modules` (seconds, no reinstall). A changed lockfile gets a new cache; old caches are kept, like the venv caches.
- **Held node_modules.** Before the clean and again before `npm ci`, the check looks for `node.exe` processes whose command line or loaded `.node` modules are under the worktree or the cache, and fails with the pid, path and command line instead of letting the unlink fail later with EPERM. It never kills a process.
- **Typecheck cache (fast tier).** `scripts/typecheck.mjs` normally disables `tsc --incremental` because its tsconfig is per-process. The fast tier sets `MYTUTOROS_TYPECHECK_CACHE` to `D:/temp/gate-env/typecheck-<lockfile key>-<tsconfig key>/tsconfig.tsbuildinfo`; the script then runs `tsc` with `--incremental --tsBuildInfoFile` at that path. A re-run of the same PR reuses the graph, while the lockfile key covers TypeScript/Next and the tsconfig key covers the include list. The full tier keeps the uncached typecheck.
- **ESLint cache (fast tier).** The changed-file lint runs with `--cache --cache-strategy content` and `--cache-location D:/temp/gate-env/eslint-<lockfile key>/<changed-set key>/eslint.cache`. The lockfile key covers ESLint and its plugins; the set key is a SHA-256 of the sorted changed files, so a repeat run of the same head lints nothing again and a different diff starts clean. Content hashing, not metadata: the checkout moves every file's mtime on every run. Cold, the step spent 2:46 on two changed files (PR #230); the second run of that head is 0:00.
- **Next build cache (full tier).** Before `npm run build`, `D:/temp/pr-check/.next/cache` is a junction to `D:/temp/gate-env/next-<lockfile key>`; the build writes its webpack filesystem cache there and the rest of `.next` stays throwaway. The junction is removed before the next run's `git clean`, exactly like the node_modules link, so the clean never walks into the cache. A changed lockfile gets a new cache.

**`-Postgres`** starts two throwaway containers on random loopback ports: `postgres:16.6-bookworm` (the image `compose.yaml` and `compose.prod.yaml` use) with database `mtos_pr_test` and a generated password, and `redis:7.4-alpine` (as `ci.yml`). It points `PLATFORM_DATABASE_URL`, `PLATFORM_TEST_DATABASE_URL` and `TEST_DATABASE_URL` at the container and `PLATFORM_REDIS_URL` at the throwaway Redis, runs the database tests - the `postgres`-marked ones, whose marker `tests/platform/conftest.py` derives at collection from the `pg_factory`/`planner_db` fixtures, plus the `integration`-marked ones - and removes both containers in a `finally`, even when tests fail. The database is discarded, so it is tuned for the work the tests do rather than for durability: its data directory is a 3 GB tmpfs (sparse; only used pages count), `fsync`, `synchronous_commit` and `full_page_writes` are off, WAL is capped at 256 MB, and a session left idle in transaction for 60 s is terminated. Each is a measurement, not a preference: with fsync on the step sat at 2 transactions per 30 s and its checkpoints ran 15 minutes; `pg_factory` creates about 30 tables per test, which cost seconds each on Docker's overlay against 170 ms on tmpfs; a 1 GB tmpfs lost the server twice, because the default 1 GB `max_wal_size` equals that mount's size and a full PGDATA kills PostgreSQL; and a connection a test left idle in transaction once held a `ShareRowExclusiveLock` on `platform_tenants` while another connection's `INSERT` waited, freezing the step for 16 minutes. It does not read `platform.env` or touch the owner's PostgreSQL/Redis. The database name contains `test`, because the migration tests refuse a database whose name does not. The generated password is never printed; the log records the image, container name and port. The step starts with `docker info`; with the engine stopped it prints `Docker is not running` and fails at once. The switch is `-Postgres` rather than `-Db`: PowerShell reserves `-db` as the alias of the common `-Debug` parameter, so a `-Db` switch cannot be declared.

**Not run by `check-pr`**, with the reason (also printed in every summary):

| Workflow step | Why it is not run here |
| --- | --- |
| `ci.yml` `rail` (Context Rail gate) | Not wired into `check-pr`; the rail gate is a separate step. |
| `ci.yml` `images` (release images) | Docker image builds run on manual dispatch or on tags, not per PR. |
| `ci.yml` backend `pip install -e monolith/application --no-deps` | Replaced by `PYTHONPATH`. The console entry point is not installed; no test invokes it. |
| `deploy-checks.yml` (shellcheck, Compose config, Caddyfile) | shellcheck is not installed on this Windows host, and the Caddy step pulls an image. |
| `dependency-audit.yml` (pip-audit, npm audit) | Queries live advisory databases, so a PR can fail without any change to it. Run it on its own schedule. |
| `image-vulnerability-scan.yml` (Trivy) | Builds the API image and reports without a gate. |
| Tests marked `redis_integration` | CI does not run them either, and they need `MYTUTOROS_TEST_REDIS_URL`. |

**What it never touches.** It does not start, stop or restart the API, worker or web, and it does not change the owner's checkout or its `platform.env`. It reads the portable Node from the main checkout (gitignored) and never copies or prints it. It runs one step at a time. The PR's own code does run on this machine, and `-Postgres` gives that code throwaway database credentials, so only check PRs you would run locally.

## Windows setup

Run PowerShell 7 commands from any directory using the absolute workspace path:

```powershell
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Install-Node.ps1'
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Invoke-Npm.ps1' ci --legacy-peer-deps
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Initialize-LocalEnvironment.ps1'
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Invoke-Compose.ps1' config --quiet
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Invoke-Compose.ps1' build minio
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Invoke-Compose.ps1' up -d --wait --wait-timeout 120
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Invoke-Compose.ps1' exec -T postgres createdb -U tutor my_tutor_os_test
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Initialize-PlatformEnvironment.ps1'
```

Initialization scripts refuse to overwrite existing credentials. On an already configured machine, skip initialization and database creation. Node 22.23.4 is portable, verified against the official archive SHA256, and uses bundled npm 10.9.9. `Invoke-Npm.ps1` changes PATH only for its process and restores it. Optional `-WorkingDirectory` is named, not positional.

For commands containing nested flags or test runner options, pass an explicit array to avoid PowerShell option binding:

```powershell
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Invoke-Npm.ps1' -NpmArguments @('run', 'test', '--', '--maxWorkers=2')
```

The explicit-array invocation was verified with a local argument probe. Use the direct portable `node.exe` for runners whose arguments conflict with PowerShell common parameters.

Docker Desktop must be running with its Linux engine. `docker desktop start` was sufficient on this machine; no security settings, privileges or global PATH settings were changed.

## Local endpoints and credentials

| Service | Loopback port |
| --- | --- |
| PostgreSQL | 55432 |
| Redis | 56379 |
| MinIO S3 / console | 59000 / 59001 |
| Mailpit SMTP / inbox | 51025 / 58025 |

All published ports bind explicitly to `127.0.0.1`. PostgreSQL and Redis require generated passwords. MinIO requires generated root credentials; these are development operator credentials, not an application's production least-privilege identity. Mailpit is an explicitly local mail sink and does not send external mail. Never place real learner data or provider credentials in this setup.

Credentials stay in ignored `monolith/runtime/.env` and `monolith/runtime/platform.env`. Do not print environment variables, run interpolated `docker compose config` without `--quiet`, commit credentials or copy them into documentation. Product commands must explicitly import process variables; upstream intentionally does not consume project-root `.env` files.

```powershell
. 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Import-PlatformEnvironment.ps1'
# For tests only:
. 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Import-PlatformEnvironment.ps1' -TestDatabase
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/application/.venv/Scripts/python.exe' 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Verify-Services.py'
```

The dedicated `my_tutor_os_test` database must not be used for development data. Tests may erase its product tables. Tests must not target `my_tutor_os`.

Install the compatible product addendum after upstream source dependencies:

```powershell
uv pip install --python 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/application/.venv/Scripts/python.exe' -r 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/application/requirements/platform.txt'
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/application/.venv/Scripts/python.exe' -m pip check
```

Scoped lint tooling is in `monolith/application/requirements/platform-dev.txt` (Ruff 0.16.0), installed in the same project virtual environment only.

## Product development entry points

`mtos.ps1 start` runs these for you. To run them yourself, in two separate terminals, after product migrations have been applied by their owner:

```powershell
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Start-PlatformApi.ps1'
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Start-PlatformWeb.ps1'
```

The API binds `127.0.0.1:58000`. Web binds `127.0.0.1:53000`, uses an isolated `.next-platform-dev` cache and upstream same-origin API rewrites. Product API authorization stays enabled; upstream's unrelated cookie gate is not the product identity gate. Insecure cookies are allowed only for the explicitly configured loopback development origins. These scripts are prepared, not claimed as live application acceptance. Uploads must remain quarantined/fail-closed unless the product scanner adapter is wired and an actual local scan succeeds.

## Local scanner and lifecycle authorities

The approved self-hosted scanner is official `clamav/clamav:1.4.3` pinned to manifest digest `sha256:75fb5fd95fcbe1d7e6d240c369c1572b686ee2c95949d1042b5148de8eddebb4`. It binds only `127.0.0.1:53310`. The only volume contains signatures at `/var/lib/clamav`; no uploaded data, user folders or application files are mounted. Local byte streams use clamd INSTREAM. FreshClam signature downloads are its only configured outbound application activity; no external scanning/upload service exists. This is not an OS-level egress firewall guarantee.

```powershell
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Invoke-Compose.ps1' up -d --wait --wait-timeout 420 clamav
```

Compose uses clamd PING/PONG readiness. Allow roughly 4 GiB RAM for signature loading and updates. A failed pull or health check is not a clean scan; do not substitute another image or bypass quarantine.

Private `platform.env` configures `PLATFORM_CLAMAV_HOST=127.0.0.1`, `PLATFORM_CLAMAV_PORT=53310`, `PLATFORM_STAGED_OBJECTS_PATH`, `PLATFORM_DELETION_LEDGER_PATH` and `PLATFORM_AGENT_STATE_ROOT`. Empty lifecycle authorities live at `monolith/runtime/state/staged-objects.jsonl` and `monolith/runtime/state/deletion-ledger.jsonl`, outside `monolith/application/` and `monolith/runtime/backups/`. `Initialize-StagedObjects.py` and `Initialize-LifecycleState.py` use exclusive create, fail when their authority already exists and never write records. Do not rerun them against an existing authority. This local directory is not independent durable production storage and must not be rolled back with backups.

## Verified infrastructure evidence

On 2026-10-31, all four Compose services started successfully. `Verify-Services.py` passed a real PostgreSQL test transaction, authenticated Redis PING, authenticated MinIO S3 put/get/delete and Mailpit SMTP/HTTP API checks. No external email was sent. The dependency compatibility check reported no broken requirements.

## MinIO source build

The official `minio/minio` image pull was denied and the official binary archive returned HTTP 410. The local image instead builds unchanged official MinIO release `RELEASE.2025-04-22T22-12-26Z`, commit `0d7408fc9969caf07de6a8c3a84f9fbb10a6739e`, using Go 1.24.2. Git verifies the full commit; Go verifies module checksums. This preserves the approved MinIO/S3 contract rather than substituting another store. The image retains the upstream license, and MinIO's AGPL obligations require review before distributing this image or modifying/deploying MinIO beyond local development.

Compose version tags pin PostgreSQL 16.6, Redis 7.4.2 and Mailpit 1.22.3. This is a development foundation, not an assertion that these historical versions meet production vulnerability gates. Runtime base images and OS package repositories can change; capture image digests and run dependency/container scanning before release.

## Safe shutdown

```powershell
& 'C:/Users/LENOVO/Desktop/my-tutor-os/monolith/runtime/Invoke-Compose.ps1' stop
```

Named volumes retain state. Do not run `down -v` or prune volumes by hand, and do not delete backups without explicit authorization. To delete the local data on purpose, use `mtos.ps1 reset -DeleteLocalData` (see "Reset local data"). Infrastructure smoke checks are not platform acceptance, backup/restore rehearsal, authorization tests or production readiness.

## Reset local data

```powershell
pwsh monolith/runtime/mtos.ps1 reset                    # lists the volumes it would delete; deletes nothing (exit 2)
pwsh monolith/runtime/mtos.ps1 reset -DeleteLocalData   # deletes them, then starts an empty stack
```

`reset -DeleteLocalData` deletes all local data of this stack: the database (accounts, courses and saved Settings, including provider keys), Redis, uploads in MinIO, the Mailpit inbox and the ClamAV signature cache. The migrations build a new database on the next start. Run it only when that data is no longer needed.

With the switch it runs these steps in order and stops at the first failure:

1. checks `platform.env` as `start` does, so a missing file stops it before anything is removed;
2. checks that Docker is running;
3. stops this repo's web, API and worker;
4. runs `Invoke-Compose.ps1 down`, which removes containers and the network but not volumes;
5. removes the five volumes by their exact names: `my-tutor-os-local_postgres_data`, `_redis_data`, `_minio_data`, `_mail_data` and `_clamav_signatures`. A volume that is already absent is skipped; any other failure stops the reset and names the volume, and the volumes after it are not touched;
6. runs `start`, which waits for PostgreSQL, applies the migrations to the empty database, and waits for the API, worker and web.

It never touches `platform.env`, Docker images, the checkout or `monolith/runtime/backups/`, and it never edits or removes the lifecycle authority files `monolith/runtime/state/staged-objects.jsonl` and `monolith/runtime/state/deletion-ledger.jsonl`. It does rewrite `monolith/runtime/state/ports.json`, as `start` does, with or without the switch: the port choices are saved before the reset runs. Before it deletes anything it prints one line with the record counts of the lifecycle authorities `state/staged-objects.jsonl` and `state/deletion-ledger.jsonl`. It does not edit either file, so after a MinIO reset their records can name objects that no longer exist; reset does not reconcile them. The ClamAV volume holds only FreshClam signatures, so the scanner downloads them again on its next start.

The stubbed Pester checks in `mtos.tests.ps1` cover the refusal without the switch, the stops before deletion, the exact volume list against `compose.yaml`, an absent volume, and a failed removal. They need no Docker.
