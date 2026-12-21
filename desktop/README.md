# MyTutorOS desktop

A Windows app for the MyTutorOS monolith (`monolith/application`). It runs the product on this
machine: PostgreSQL, the migrations, a local mail inbox, the API, the agent worker and the
production web app. It updates itself from the release feed. Nothing in it is a dev stack.

```text
desktop/
  src/main.js          Electron main: window first, splash only on a slow start, menu, updates, quit
  src/monolith.js      starts and stops the stack; web first in parallel, adopts a warm stack
  src/warmstack.js     the saved pids/build of the last stack; health-checked before adoption
  src/startup.js       monotonic stage marks, one `startup ... stage=...` line in desktop.log
  src/config.js        the desktop's ports, database name and the environment each service gets
  src/home.js          the data home: layout, manifest, lifecycle files
  src/secrets.js       per-home secrets, encrypted with Windows (DPAPI) through safeStorage
  src/runtimes.js      where the staged pieces live; extracts the bundled runtime archive once
  src/update.js        the feed: normalised URL, refused credentials, electron-updater setup
  src/settings.js      per-user settings (data folder, feed override, keep the stack warm)
  python/mtos_desktop/ desktop entry points: API, worker, in-process rate limits, database helper
  scripts/             prepare-runtime, release.ps1, startup-budget.ps1, serve-feed
  requirements/        windows-x64-desktop.lock.txt: the desktop's Python dependencies, hashed
  config/update.json   the default update feed
  tests/ python/tests/ unit tests (node:test, unittest)
```

## What runs

| Piece | How | Port / place |
| --- | --- | --- |
| Web | Next.js production standalone build of `monolith/application/web` | `127.0.0.1:47010` |
| API | `uvicorn mtos_desktop.api:create_app` (the product's platform app) | `127.0.0.1:47011` |
| Worker | `python -m mtos_desktop.worker` (the product's platform worker with the agent gateway) | no port |
| PostgreSQL 16 | `initdb` / `pg_ctl` from `@embedded-postgres/windows-x64` (pinned) | `127.0.0.1:47432`, database `mytutoros_desktop` |
| Mail inbox | mailpit 1.22.3, SHA-256 checked; receives the product's verification mail | SMTP `47025`, page `47026` |

These ports are not the developer stack's (PostgreSQL 55432, Redis 56379, API 58000, web 53000,
Mailpit 58025 and 51025) and not the legacy desktop's (3010, 8011, 8002). The database is never
`my_tutor_os`. Each service gets an explicit environment; nothing from the Windows shell with a
`PLATFORM_*` name reaches it, and the repository's `platform.env` is never read.

Those are the **default profile's** ports. Each home records its own port set in `home.json`; an
explicitly isolated profile (`--user-data-dir=...`) is given its own recorded ports instead of the
fixed ones, so it can run beside the default profile, and it extracts its runtime under its own
data home (`<home>\runtime\<digest>`) rather than the shared
`%LOCALAPPDATA%\MyTutorOS\runtime` cache the default profile keeps.

**Redis is not used.** The product's sign-in and agent routes need a rate-limit store, and the
local profile does not provide Redis. The desktop gives the product's own `RateLimiter` an
in-process store (`python/mtos_desktop/memory_redis.py`), the same choice the legacy desktop
made with `memory://`. Limits last for the life of the running app and reset when it restarts.

**Agent.** `PLATFORM_AGENT_ENABLED=true`, as in the local product. Provider keys are entered by the
user in Settings -> AI agent and are sealed with a key generated on this machine. No key, token
or `platform.env` value is in the installer.

## Startup

The window is created before any service starts, and the web server is the first thing the stack
launches. PostgreSQL, the database check, migrations, the API and the worker run in parallel with
it; the window loads the product as soon as the web server answers, not when the API is ready. On a
later launch the app adopts the services the previous launch left running, so the database chain is
not repeated at all.

Two numbers are measured, both from the start of the Electron process:

- **T_shell** — the product UI has painted (`shell-painted` for the signed-in nav shell,
  `auth-painted` for the signed-out sign-in screen; neither is the splash).
- **T_ready** — the web server, PostgreSQL, migrations, API and worker are all ready.

### Measured on this machine

Windows 11 Pro (10.0.22631), x64, 8 logical cores, 16,264 MB RAM. The runs below used the unpacked
`dist/win-unpacked` build of 0.0.4 with a warm stack, and were taken while other builds on the
machine kept the CPU busy. Five runs after one warm-up:

| Run | Web | DB | API | Product UI | Ready |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 432 ms | 448 ms | 449 ms | 1,267 ms | 1,288 ms |
| 2 | 384 ms | 399 ms | 401 ms | 1,158 ms | 1,184 ms |
| 3 | 332 ms | 347 ms | 349 ms | 1,063 ms | 1,083 ms |
| 4 | 438 ms | 460 ms | 461 ms | 1,224 ms | 1,250 ms |
| 5 | 463 ms | 478 ms | 481 ms | 1,143 ms | 1,170 ms |

Median T_shell **1.16 s**, p95 **1.27 s**; median T_ready **1.18 s**, p95 **1.29 s**. The profile on
this machine is signed out, so all five runs painted the sign-in screen. A separate five-run set on
`/discover`, which renders the anonymous nav shell without an account, measured the signed-in-style
shell at 894, 1,166, 1,016, 892 and 1,077 ms: median **1.02 s**, p95 **1.17 s** (ready median
1.04 s, p95 1.20 s). Run that check with `-StartUrl http://127.0.0.1:47010/discover`; the default
launch path stays the product root.

The cold path is still honest and still slow: a warm-up start with the services stopped but the
database already created took **21 s**, **45 s** and **58 s** on different runs (disk and machine
load dominate), and a first start that creates the cluster and migrates can take minutes. That is
the one-time setup, and it is shown as the splash with the current stage, not counted as a warm
start. PostgreSQL crash recovery is also exempt; it asks whether to keep waiting.

### Run the measurement

```powershell
pwsh desktop/scripts/startup-budget.ps1                     # installed app, 5 runs
pwsh desktop/scripts/startup-budget.ps1 -App desktop/dist/win-unpacked/MyTutorOS.exe
pwsh desktop/scripts/startup-budget.ps1 -Runs 5 -KeepWarm  # leave services running afterwards
```

The script starts the app, waits for the `ready` stage, stops only the Electron main process, and
repeats. The detached services stay up between runs. It prints every run and fails (exit 1) when
the median shell is over 5 s, the p95 over 6 s, or the median ready is over 8 s. The first run is a
warm-up and is not counted. Unless `-KeepWarm` is passed, it stops the local services at the end.

The app writes one line per stage to `<home>\logs\desktop.log`:

```text
startup run=budget-231113-2 stage=web-ready ms=465 adopted=1
startup run=budget-231113-2 stage=db-ready ms=489 adopted=1
startup run=budget-231113-2 stage=migrations ms=490 skipped=1 warm=1
startup run=budget-231113-2 stage=api-ready ms=492 adopted=1
startup run=budget-231113-2 stage=worker-ready ms=493 adopted=1
startup run=budget-231113-2 stage=web-loaded ms=881 url=http://127.0.0.1:47010/discover
startup run=budget-231113-2 stage=first-data-response ms=994 status=200
startup run=budget-231113-2 stage=first-paint ms=1165 kind=shell
startup run=budget-231113-2 stage=shell-painted ms=1166
startup run=budget-231113-2 stage=window-shown ms=1196
startup run=budget-231113-2 stage=ready ms=1197
```

### The warm stack

When the window closes, the app exits but leaves PostgreSQL, the API, the worker, the web server and
the mail inbox running (they write to their own log files and are detached). The next launch
health-checks each one and adopts it. The trade-off is memory: about **411 MB** resident for the
five idle services on this machine, with idle CPU effectively zero; the services keep running until
the machine is restarted or you stop them. Closing MyTutorOS is therefore not the same as stopping
its local server.

Settings:

- `%APPDATA%\MyTutorOS\settings.json`, key `keepStackWarm` (default `true`). Turn it off to make
  every close stop the stack; every launch is then a cold start.
- **Runtime -> Keep local services running after this window closes** toggles the same setting.
- **Runtime -> Stop local services now** stops them and leaves the window open.
- **Runtime -> Start local services** starts them again.
- **Runtime -> Stop local services and quit** is the clean stop.
- `MyTutorOS.exe --stop-services` stops a recorded warm stack and exits (used by the script).

A stack recorded by another build (after an update) is never adopted: the web app, API and worker
are replaced so new code is never served by old processes. PostgreSQL and the mail inbox are data
services and may be kept, with migrations run when the bundled schema head differs.

## Data folder

Default: `%APPDATA%\MyTutorOS\home` (Electron's user data folder, named after the product). Set
`MYTUTOROS_HOME` to choose another.

```text
home.json          manifest (kind mytutoros-monolith-desktop-home, schema 1)
secrets/           desktop-secrets.json: PostgreSQL password and agent key, encrypted by Windows
pgdata/            the PostgreSQL cluster (created on first start)
state/             deletion ledger, staged-object register, agent state, mailpit.db
backups/           PLATFORM_BACKUP_ROOT
logs/              postgres.log, postgres-init.log, database.log, migrate.log, api.log, worker.log,
                   web.log, mailpit.log, desktop.log
```

The data folder is outside the install folder, so updates and uninstalls leave it alone (the
uninstaller keeps it). Other folders, including the legacy desktop's data, are not touched.

## Runtime archive

The installer carries the Python environment, the monolith sources, PostgreSQL, mailpit and the
web build as one solid `runtime.7z` plus `7za.exe`, not as tens of thousands of loose files. On
first start the app extracts it into `%LOCALAPPDATA%\MyTutorOS\runtime\<sha256>` (outside the
install folder and out of the roaming profile) and writes a `.ready` marker. Later starts reuse
that folder; after an update the new archive's digest gets its own folder and the previous one is
removed. Extraction happens in a private `.tmp-…` folder and is published with a single rename,
retried briefly: an interrupted start, or a file Windows still holds, leaves a folder that the next
start renames aside instead of failing. A stale `python/` or `web/` left in the install folder by an
older layout is ignored, because the archive always wins.

PostgreSQL is built with the MSVC runtime, which Windows does not include. The archive therefore
carries `msvcp140.dll`, `vcruntime140.dll` and `vcruntime140_1.dll` in `postgres/bin`, taken from
`desktop/vendor/msvc-runtime/x64` and pinned there by SHA-256. `prepare-runtime` reads the import
table of every startup binary (`initdb.exe`, `pg_ctl.exe`, `postgres.exe`) and the local DLLs they
load: an import that is neither a Windows DLL nor a file in `postgres/bin` fails the build before
the archive is made. This is the check for the 0.0.6 failure, where a build machine's installed
VC++ redistributable hid the missing DLL and a clean machine could not create the cluster.

## First run and sign-up

The first start extracts the runtime, creates the data folder, the secrets, the cluster and the
schema, then opens the web app. The local install is the owner of this machine and needs no
sign-in wall. The bundled mail inbox is a development aid for the flows that send mail, such as
account verification: a consumer build has no menu link to it. Start the app with
`MYTUTOROS_DEV_TOOLS=1` to show **Runtime -> Open local mail inbox** and the DevTools toggle, open
the message and follow the link. Nothing is sent to the internet.

## Google sign-in

Google sign-in uses one OAuth client of type **Desktop app**. That type is a public client: it has
no usable secret, and the app proves itself with PKCE, which is already implemented in the product
(`platform/identity/google.py`, covered by `tests/platform/test_google_login.py` and
`tests/platform/test_google_public_client.py`).

- The only value a build needs is the public client ID. Put it in `desktop/oauth.local.json`
  (gitignored) or in `MYTUTOROS_GOOGLE_CLIENT_ID` when building:

  ```json
  { "google_client_id": "000000000000-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.apps.googleusercontent.com" }
  ```

  `prepare-runtime` records it in the runtime `manifest.json`; the app passes it to the API as
  `PLATFORM_GOOGLE_CLIENT_ID`. A build without the file simply has no Google button.
- The exact redirect URI the default profile's flow uses is
  `http://127.0.0.1:47010/api/v1/auth/google/callback` (an isolated profile uses its own recorded
  web port). Google's desktop-client loopback rule
  accepts any port, and a Desktop-app client has no redirect-URI field in the Cloud console, so
  nothing has to be registered there. If Google ever refuses the path, the same flow works with
  `http://127.0.0.1:47010/`; the API builds the URI from `PLATFORM_PUBLIC_BASE_URL`.
- Scopes are `openid email profile`. No refresh token is stored: the app only needs the identity.
- `PLATFORM_SIGNING_KEY`, which seals the state cookie, is generated per install into the
  DPAPI-protected secret store on first start. It never ships and is never shared between installs.

## Updates

The installed app checks the feed on start (about eight seconds after the window opens) and from
**Help -> Check for updates**.

1. If a newer version exists, the app shows **Update available vX**. *Download* fetches the
   installer and its manifest from the feed.
2. electron-updater checks the installer's SHA-512 against `latest.yml` before anything is
   installed. A mismatch is refused and the current version keeps running.
3. *Restart and install* stops the local services, then runs the installer silently and starts
   the new version. The data folder is not changed.

The feed is a plain URL with no token. The default is the public releases repository
`nguyenhoanhson797/my-tutor-os-releases`
(`https://github.com/nguyenhoanhson797/my-tutor-os-releases/releases/latest/download/`). Set
`MYTUTOROS_UPDATE_FEED_URL` to point an install elsewhere, for example a local test feed
(`http://127.0.0.1:47090/`). The environment value is written into the settings file
(`%APPDATA%\MyTutorOS\settings.json`, key `updateFeedUrl`) when it is first seen, so it also
survives the restart that an update makes. A feed URL that has credentials, a query, or is not
`https` (except loopback for tests) is refused by the code. A public feed with no release reports
"No update is available yet" rather than electron-updater's authentication-token wording.

No signing key pair is needed: electron-updater verifies the manifest's SHA-512. Code signing is
not set up (see below).

## Build a release

```powershell
cd desktop
npm install                                   # Electron, electron-builder, electron-updater, PostgreSQL binaries
pwsh scripts/release.ps1 -Version 0.0.2       # stage, build, check, write SHA256SUMS.txt
pwsh scripts/release.ps1 -Version 0.0.2 -CheckStartup   # also gate on the 5-run startup budget
pwsh scripts/release.ps1 -Version 0.0.2 -Publish   # only with explicit intent: creates the GitHub release
```

- `prepare-runtime` needs a portable CPython 3.13. `uv python install 3.13` provides one; or set
  `MYTUTOROS_PYTHON_HOME`. Every Python package comes from
  `requirements/windows-x64-desktop.lock.txt` with its hash. The desktop lock keeps the platform
  API and worker, the model providers, LangGraph and the deepagents course engine (whose
  `create_deep_agent` import the course build needs), and leaves out the upstream module surfaces
  (knowledge/RAG, partners, parsers, research).
- The web app is built with `npm ci --legacy-peer-deps` and `npm run build` in
  `monolith/application/web`. The first build takes several minutes.
- `release.ps1` changes only the `version` field of `package.json`, builds the NSIS installer,
  checks `latest.yml` (version, file name and SHA-512) against the installer, and writes
  `desktop/dist/release/<version>/` with the installer, its `MyTutorOS-Setup.exe` alias,
  `latest.yml`, its blockmap and `SHA256SUMS.txt`. The alias is a byte copy of the versioned
  installer, so `.../releases/latest/download/MyTutorOS-Setup.exe` is a stable download link.
- The entry-module gate runs on the loose runtime tree inside `prepare-runtime`, before it writes
  `runtime.7z` and deletes `python/` and `app-src/`. Step 2b of `release.ps1` therefore checks a
  staged python tree only when one is there (a reused runtime under `-SkipRuntime`); with only
  `runtime.7z` staged it prints that `prepare-runtime` gated the modules before archiving and
  skips, and a runtime with neither is refused.
- The script refuses to start from a working tree with uncommitted changes (the version bump it
  makes itself is the one allowed change): a release is built from a commit, so its tag reproduces
  it. With `-Publish` it also refuses a version that is not newer than the latest published
  release, because an installed app never updates to an older or repeated version.
- `-Publish` uploads only those files (five assets: the versioned installer, its
  `MyTutorOS-Setup.exe` alias, `latest.yml`, the blockmap and `SHA256SUMS.txt`) to
  `nguyenhoanhson797/my-tutor-os-releases` with `gh`. Nothing from the source tree is uploaded.

Without `-Publish`, nothing leaves this machine.

## Code signing and SmartScreen

The build is **unsigned** (`signAndEditExecutable: false`, no certificate). Windows SmartScreen
shows *Windows protected your PC* the first time the installer runs. Choose *More info -> Run
anyway*, or verify the installer first with `SHA256SUMS.txt` from the release. Signing needs a
code-signing certificate, which is not bought yet.

## Links out of the app

`window.open` and `<a target="_blank">` are denied inside the window. The product calls
`window.mytutorosDesktop.openExternal(url)`, exposed by `src/preload.js` through `contextBridge`;
the main process accepts only `http:`, `https:` and `mailto:` addresses and hands them to the OS
browser. `file:`, `javascript:`, `data:`, other schemes and non-string input are refused on both
sides of the bridge. The window keeps `contextIsolation: true`, `sandbox: true` and
`nodeIntegration: false`; `tests/external-links.test.js` covers the allow/deny matrix and checks
that the bridge exposes nothing besides `openExternal` and the two marketplace bridges below.

## The marketplace

The page's marketplace account (Settings > General) signs in to the marketplace service with the
device-code flow. The desktop's main process owns that connection, not the page:

- `src/marketplace-transport.js` makes the HTTPS call (Electron's `net.fetch`, which is not subject
  to CORS, so the packaged page's origin never needs to be on any allowlist) and adds
  `Authorization: Bearer` itself. The page sends `{ path, method, body, auth }` over
  `window.mytutorosDesktop.marketplaceTransport.send`, where `auth` is `none`, `session` or
  `refresh`; it gets back the parsed body or a typed error `{ status, code, message, retry_after }`.
  A token answer (`/auth/device/token`, `/auth/refresh`) is sealed here and the page is given only
  `token_type`, `expires_in`, `refresh_expires_in` and `account_id`. No token and no header ever
  crosses IPC.
- `src/marketplace-tokens.js` seals the session with DPAPI in `secrets/marketplace-session.json`
  (never in `desktop-secrets.json`). Where Windows cannot encrypt, the session is held in the main
  process's memory only and is gone when the app quits; there is no plain-text fallback. The page
  can ask whether a session exists and when it lapses (`marketplaceTokens.load`), and forget it
  (`clear`); it cannot read or write a token.
- Every channel answers only the product's own origin.

The marketplace is **off** unless an origin is configured. The first set source wins:

1. `MYTUTOROS_MARKETPLACE_URL` in the environment;
2. `{"marketplaceUrl": "https://…"}` in `config/marketplace.json`;
3. the build's address, which `prepare-runtime` records in `runtime/manifest.json` as `marketplace_url`
   from the build's `NEXT_PUBLIC_MARKETPLACE_URL` (the same value the web build inlines).

A set value is judged as it is and never replaced by a later source. The rule is in
`src/marketplace-origin.js` and matches the web build's: `https:` anywhere, `http:` only for
`localhost`, `127.0.0.1` or `[::1]` (the local stub), no credentials. Unset everywhere means off: every
request, including device-code activation, is refused with `marketplace_host_not_configured` before any
vault read or network call; a bad value is `marketplace_host_invalid` or `marketplace_host_insecure`.
No host is guessed. No marketplace host is live yet; the hosted origin is reserved and is not a default.

`prepare-runtime` reads `NEXT_PUBLIC_MARKETPLACE_URL`, stops on a value that fails the rule, passes the
checked origin to the web build, and writes it to the manifest. With `--skip-web` it keeps the origin
the existing web build was made with, and refuses a different one (rerun without `--skip-web`).
`tests/marketplace-transport.test.js`, `tests/marketplace-tokens.test.js` and `tests/prepare-runtime.test.js`
cover the sender check on every channel, the resolution order, the https and loopback rule, the named
refusal, and that no token string is returned.

## Tests

```powershell
npm test                 # node:test: config, home, secrets, update feed, runtime start failures,
                         # warm-stack state, startup stage parsing and statistics
npm run test:python      # unittest: the in-process rate limits and the database name guard
npm run smoke            # starts Electron, checks the same contracts, exits
pwsh scripts/startup-budget.ps1   # 5 warm launches against the real budget (see Startup)
```

Every diff that touches `desktop/` makes the pre-merge gate run `npm test` (with a lockfile-cached
`npm ci --ignore-scripts`) and import `scripts/prepare-runtime.mjs` without building it, so a
renamed staging helper or a broken suite cannot merge on a green gate (`monolith/runtime/README.md`).

## Limits

- The app runs on Windows x64 only.
- Redis is replaced by an in-process rate-limit store (see above).
- Uploads are kept on disk in the desktop home, not in S3: there is no object store here, so
  `PLATFORM_ASSET_STORAGE=local` writes them under `PLATFORM_ASSET_LOCAL_DIR` (the home's
  `assets/`) and the format/size scanner runs instead of ClamAV, which is not configured. Uploads
  are capped at 25 MiB each with a 200 MiB per-account quota unless those variables are set.
  Google sign-in is not configured.
- The mail inbox is local: verification goes to the desktop's inbox, not to a real address.
- The legacy desktop and this app both use the shortcut name *MyTutorOS*. Installing this app
  overwrites the legacy build's Start menu and desktop shortcuts, and the legacy shortcuts are not
  restored. Both builds stay listed in Apps under the same name; uninstall the one you do not use.
- Measured on the test machine (Windows 11, x64): the installer is 413 MiB. The installed runtime is
  1,029 MB in about 48,000 files; the Python environment alone is 785 MB in 41,848 files. The first
  silent install took about 50 minutes; an update over an installed version took about 11 minutes.
  A first start with a new data folder (PostgreSQL initialisation and migrations) took about 3
  minutes. Before the warm-stack work a later start took 30 to 70 seconds serial; it now adopts the
  running services and measures 1.6 s median to the product UI (see **Startup** above).
- After an unclean shutdown (power loss, force-quit, a killed process) PostgreSQL replays its crash
  recovery on the next start. Recovery time follows the size of the data directory and the speed of
  the disk (it is mostly fsync), so it has no small upper bound. Measured on this machine's D: HDD:
  a 66.5 MB cluster holding 200 courses took 79.8 s of recovery by itself and 157 s from "starting
  PostgreSQL" to "preparing the local database" (176.5 s from launch to running); 116.1 s was
  observed on a nearly empty cluster under heavier disk sync, and a 21,600-file data directory took
  320 s. MyTutorOS waits up to 10 minutes, then says the database is **still recovering** rather
  than failed and asks whether to keep waiting.
  Choosing Quit stops PostgreSQL before the app exits, and a real failure always stops it before
  the fatal dialog is shown, so a declared failure never leaves a database running.
  `MYTUTOROS_POSTGRES_START_TIMEOUT_MS` raises or lowers that 10-minute wait for testing or for an
  unusually large data folder; values below one second are ignored, and setting it very low makes
  a normal start ask about recovery.
