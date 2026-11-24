# Desktop shell

> **Legacy:** this desktop build bundles the legacy child repos (`mytutoros-api`, `mytutoros-agent`, `mytutoros-web`) and does not include the monolith agent work. The product is `monolith/application`.

A one-window installer for a local MyTutorOS instance. It creates a device data home,
protects its secrets with a passphrase, starts the API, Agent, worker and web from that
folder, and shows the app. The native device runtime needs no Docker, PostgreSQL, Redis or
MinIO; the older compose runtime remains available as an option.

```text
desktop/
  src/main.js        # Electron main: windows, menu, lifecycle
  src/preload.js     # the launcher's IPC bridge (the web window has no preload)
  src/device.js      # native device runtime: home, env, processes, readiness
  src/runtimes.js    # bundled Python/Node/web resolution
  src/home.js        # data-home contract, secrets, layout (mirrors deploy/local/home.py)
  src/vault.js       # AES-256-GCM + scrypt passphrase vault
  src/services.js    # docker compose up/down, readiness polling (compose option)
  src/update.js      # update manifest check
  src/settings.js    # per-user settings
  src/renderer/      # splash/unlock screen and its assets
  scripts/           # prepare-runtime: stage Python, Node and the web build
  runtime/           # staged build artifacts (git-ignored)
  tests/             # node:test units
```

## Develop

```bash
cd desktop
npm install
npm test
npm run smoke       # Electron starts, exercises home/vault/update, exits
npm start
```

`npm start` opens the app. On the first run it creates the device home automatically, shows
the brand splash while the services start, then loads the web app — no setup screen. A
passphrase-protected home is the only case that shows the unlock screen. The default runtime
is the native device runtime: four local processes against one SQLite file, with the built web
app. Choosing the compose runtime instead builds the self-host images from the checkout and
can take several minutes; later starts reuse them.

Useful environment variables:

| variable | effect |
|---|---|
| `MYTUTOROS_HOME` | default home folder (otherwise `%APPDATA%/MyTutorOS/home`) |
| `MYTUTOROS_USER_DATA` | separate settings/temporary data for a test run |
| `MYTUTOROS_RUNTIME` | `device` (default) or `compose` |
| `MYTUTOROS_DEVICE_HOME` | explicit device home folder |
| `MYTUTOROS_COMPOSE` | explicit `compose.yaml` path |
| `MYTUTOROS_UPDATE_URL` | default update manifest URL |
| `MYTUTOROS_API_PYTHON` / `MYTUTOROS_AGENT_PYTHON` | override the Python interpreter |
| `MYTUTOROS_NODE` | override the Node executable used for the web server |
| `MYTUTOROS_WEB_COMMAND` | override the web server command |
| `MYTUTOROS_RUNTIME_DIR` | where `prepare-runtime` stages the bundled runtimes |
| `MYTUTOROS_MARKETPLACE_PUBLIC_KEY` | pinned cloud public key (PEM or a file path) for signed package import |

## Build the installer

```bash
npm run prepare-runtime   # stage runtime/python, runtime/web and optional runtime/node
npm run pack              # unpacked app: dist/win-unpacked/MyTutorOS.exe
npm run dist              # NSIS installer: dist/MyTutorOS-Setup-0.1.0.exe
```

`npm run dist` runs `prepare-runtime` first. The web build is copied from
`mytutoros-web/.next/standalone`. Python cannot be built from this repository, so point the
script at a relocatable CPython 3.12 (python-build-standalone) one of these ways:

| variable | effect |
|---|---|
| `MYTUTOROS_PYTHON_HOME` | copy an existing portable Python directory |
| `MYTUTOROS_PYTHON_ARCHIVE` | extract a local `.zip` / `.tar.gz` |
| `MYTUTOROS_PYTHON_ARCHIVE_URL` | download and extract an archive |
| `MYTUTOROS_NODE_HOME` / `MYTUTOROS_NODE_ARCHIVE(_URL)` | optional standalone Node |

The script installs the union of the API and Agent declared dependencies into the staged
interpreter, then drops pip, which nothing imports at runtime. Without a Node source the app
uses the Node embedded in Electron (`ELECTRON_RUN_AS_NODE=1`), so no host Node is required.
The installer bundles the API and Agent sources, the compose file, `postgres-init` and the
staged runtime; the web app ships only as its built standalone server. It is large (about
243 MB) because it carries the interpreters and the built web app.

The NSIS installer is per-user and lets the user choose the folder, then creates a Desktop and
a Start Menu shortcut. The executable, the window, the installer and the shortcuts all use
`assets/icon.ico` (installer) and `src/assets/icon.png` (window and splash), both derived from
`mytutoros-web/public/brand/icon-512.png`. Installing writes about 760 MB in roughly 12,000
files; with real-time antivirus enabled the copy can take several minutes.

## First run

A device home has no mail server. The API runs with `AUTO_VERIFY_SIGNUPS=true`, so a new
local account is verified at sign-up and the web signs in and enters directly; there is no
email link to wait for. The private self-host compose profile sets the same flag. The cloud
never does: it always verifies a new account by email.

## Real accounts: email verification and Google

**Runtime → Sign-in settings…** (or `Ctrl+,`, or `MyTutorOS.exe --signin-settings`) adds the
two things a device home leaves out by default:

- **Email verification.** With an SMTP account configured, sign-up answers `check_email` and
  mails a single-use token with a link to `/verify-email`. Gmail works with
  `smtp.gmail.com`, port `587` (STARTTLS), the full address as the username, a 16-character
  app password (Google requires 2-Step Verification first) and the same address in *From*.
  Without SMTP the home keeps verifying accounts at sign-up and sends nothing.
- **Google sign-in.** With an OAuth client ID and secret, the sign-in page shows *Continue
  with Google*; a first sign-in creates the account. In Google Cloud Console create a **Web
  application** client and add the redirect URI for this device exactly:
  `http://127.0.0.1:3010/api/v1/auth/google/callback`.

Saving restarts the local services; the splash covers the gap. Values are injected as
environment variables when the API starts, so a passphrase home keeps its encrypted dotenv
untouched. The SMTP password and client secret are encrypted with Windows DPAPI inside
`%APPDATA%/mytutoros-desktop/signin.json`; the rest of the file is ordinary configuration.

The web origin is also `PUBLIC_BASE_URL` for the device, so Google's callback returns to
`127.0.0.1:3010` and the app finishes the sign-in there. Older homes that recorded the API
port are corrected at start; a real public origin (a tunnel or reverse proxy) is kept.

## The passphrase home

With a passphrase, `config/.env`, `agent/config/.env` and both signing keys are AES-256-GCM
ciphertext at rest. Starting decrypts them into `<home>/runtime`, which is deleted on stop
and on a failed start. The passphrase is never written to disk. The same home opened from
the CLI (`deploy/local`) is recognized as locked; the CLI refuses to start it and points at
the desktop app.

Without a passphrase the home works but the secrets are plaintext files with user-only
permissions. The desktop window says which state the home is in.

## Marketplace imports

The device runtime is a marketplace client, never a commerce host. The home sets
`DEPLOYMENT_ROLE=selfhost`, so the API exposes no marketplace routes and refuses catalog
listing writes. To import a purchased, signed package offline, put the cloud public key at
`<home>/secrets/marketplace_public_key.pem` (or set
`MYTUTOROS_MARKETPLACE_PUBLIC_KEY` to the PEM or a file path). The shell injects it as
`MARKETPLACE_PUBLIC_KEY` at start; it is never written to the dotenv file. The package
screen then accepts the download and the import still creates a draft.

## Updates

There is no silent auto-updater. Set an update URL to a JSON document:

```json
{ "version": "0.2.0", "url": "https://example.test/download", "notes": "What changed." }
```

**Help -> Check for updates** compares it with the running version and says whether a newer
release exists. Code signing and download/install are not implemented yet.

## Limits

- **No code signing.** Windows SmartScreen warns on the unsigned installer.
- **No auto-update.** The check is manual and only reports.
- **Fixed ports** 3010/8011/8002 mean one desktop instance and one self-host instance cannot
  share a machine at the same time.
- **The build needs a portable Python archive.** The runtime is not downloaded at build time
  by default; set one of the `MYTUTOROS_PYTHON_*` variables.
- **The installer is large** because it carries Python, the built web app and the sources.
- **The device schema is version 1.** A newer database is refused; there is no forward
  migration yet.
