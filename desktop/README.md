# MyTutorOS desktop

A Windows app for the MyTutorOS monolith (`monolith/application`). It runs the product on this
machine: PostgreSQL, the migrations, a local mail inbox, the API, the agent worker and the
production web app. It updates itself from the release feed. Nothing in it is a dev stack.

```text
desktop/
  src/main.js          Electron main: splash, window, menu, update prompts, quit
  src/monolith.js      starts and stops the stack in order; readiness; never logs secrets
  src/config.js        the desktop's ports, database name and the environment each service gets
  src/home.js          the data home: layout, manifest, lifecycle files
  src/secrets.js       per-home secrets, encrypted with Windows (DPAPI) through safeStorage
  src/runtimes.js      where the staged pieces live; extracts the bundled runtime archive once
  src/update.js        the feed: normalised URL, refused credentials, electron-updater setup
  src/settings.js      per-user settings (data folder, optional feed override)
  python/mtos_desktop/ desktop entry points: API, worker, in-process rate limits, database helper
  scripts/             prepare-runtime (stage and archive), release.ps1 (version, build, check, -Publish), serve-feed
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

**Redis is not used.** The product's sign-in and agent routes need a rate-limit store, and the
local profile does not provide Redis. The desktop gives the product's own `RateLimiter` an
in-process store (`python/mtos_desktop/memory_redis.py`), the same choice the legacy desktop
made with `memory://`. Limits last for the life of the running app and reset when it restarts.

**Agent.** `PLATFORM_AGENT_ENABLED=true`, as in the local product. Provider keys are entered by the
user in Settings -> AI agent and are sealed with a key generated on this machine. No key, token
or `platform.env` value is in the installer.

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

## First run and sign-up

The first start extracts the runtime, creates the data folder, the secrets, the cluster and the
schema, then opens the web app. A new account must be verified: the product sends a verification
link to the local mail inbox. Use **Runtime -> Open local mail inbox**, open the message and follow
the link. Nothing is sent to the internet.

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
- The exact redirect URI the flow uses is
  `http://127.0.0.1:47010/api/v1/auth/google/callback`. Google's desktop-client loopback rule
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
pwsh scripts/release.ps1 -Version 0.0.2 -Publish   # only with explicit intent: creates the GitHub release
```

- `prepare-runtime` needs a portable CPython 3.13. `uv python install 3.13` provides one; or set
  `MYTUTOROS_PYTHON_HOME`. Every Python package comes from
  `requirements/windows-x64-desktop.lock.txt` with its hash. The desktop lock keeps the platform
  API and worker, the model providers and LangGraph, and leaves out the upstream module surfaces
  (knowledge/RAG, partners, parsers, research) and the optional deepagents engine.
- The web app is built with `npm ci --legacy-peer-deps` and `npm run build` in
  `monolith/application/web`. The first build takes several minutes.
- `release.ps1` changes only the `version` field of `package.json`, builds the NSIS installer,
  checks `latest.yml` (version, file name and SHA-512) against the installer, and writes
  `desktop/dist/release/<version>/` with the installer, `latest.yml`, its blockmap and
  `SHA256SUMS.txt`.
- The script refuses to start from a working tree with uncommitted changes (the version bump it
  makes itself is the one allowed change): a release is built from a commit, so its tag reproduces
  it. With `-Publish` it also refuses a version that is not newer than the latest published
  release, because an installed app never updates to an older or repeated version.
- `-Publish` uploads only those four files to `nguyenhoanhson797/my-tutor-os-releases` with `gh`.
  Nothing from the source tree is uploaded.

Without `-Publish`, nothing leaves this machine.

## Code signing and SmartScreen

The build is **unsigned** (`signAndEditExecutable: false`, no certificate). Windows SmartScreen
shows *Windows protected your PC* the first time the installer runs. Choose *More info -> Run
anyway*, or verify the installer first with `SHA256SUMS.txt` from the release. Signing needs a
code-signing certificate, which is not bought yet.

## Tests

```powershell
npm test                 # node:test: config, home, secrets, update feed, runtime start failures
npm run test:python      # unittest: the in-process rate limits and the database name guard
npm run smoke            # starts Electron, checks the same contracts, exits
```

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
  minutes; a later start took 30 to 70 seconds.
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
