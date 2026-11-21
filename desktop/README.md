# Desktop shell

A one-window installer for a local MyTutorOS instance. It creates a device data home,
protects its secrets with a passphrase, starts the API, Agent and web from that folder,
and shows the app. The user never runs compose; the shell manages Docker.

```text
desktop/
  src/main.js        # Electron main: windows, menu, lifecycle
  src/preload.js     # the launcher's IPC bridge (the web window has no preload)
  src/home.js        # data-home contract, secrets, layout (mirrors deploy/local/home.py)
  src/vault.js       # AES-256-GCM + scrypt passphrase vault
  src/services.js    # docker compose up/down, readiness polling
  src/update.js      # update manifest check
  src/settings.js    # per-user settings
  src/renderer/      # setup, runtime and update screen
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

`npm start` opens the launcher. Create a home (passphrase optional), press **Start**. The
first start builds the images from the checkout and can take several minutes; later starts
reuse them. Once ready the app opens in a second window. **Runtime → Show launcher** returns
to the controls.

The shell passes the home's `config/.env` to compose with `--env-file`; it never reads
`deploy/selfhost/.env`, so a fresh machine or installed app needs no repository secrets.

Useful environment variables:

| variable | effect |
|---|---|
| `MYTUTOROS_HOME` | default home folder (otherwise `%APPDATA%/MyTutorOS/home`) |
| `MYTUTOROS_USER_DATA` | separate settings/temporary data for a test run |
| `MYTUTOROS_COMPOSE` | explicit `compose.yaml` path |
| `MYTUTOROS_UPDATE_URL` | default update manifest URL |

## Build the installer

```bash
npm run pack       # unpacked app: dist/win-unpacked/MyTutorOS.exe
npm run dist       # NSIS installer: dist/MyTutorOS-Setup-0.1.0.exe
```

The installer bundles the three repositories (without `.git`, virtualenvs or `node_modules`)
and `deploy/selfhost/compose.yaml`, so the first start can build the images on the target
machine. Electron itself is bundled. Docker Desktop (or another Docker engine) must already
be installed and running; bundling the engine is a separate, licensed distribution problem.

## The passphrase home

With a passphrase, `config/.env` and both signing keys are AES-256-GCM ciphertext at rest.
Starting decrypts them into `<home>/runtime`, which is deleted on stop and on a failed start.
The passphrase is never written to disk. The same home opened from the CLI (`deploy/local`)
is recognized as locked; the CLI refuses to start it and points at the desktop app.

Without a passphrase the home works but the secrets are plaintext files with user-only
permissions. The launcher says which state the home is in.

## Updates

There is no silent auto-updater. Set an update URL to a JSON document:

```json
{ "version": "0.2.0", "url": "https://example.test/download", "notes": "What changed." }
```

**Help → Check for updates** compares it with the running version and says whether a newer
release exists. Code signing and download/install are not implemented yet.

## Limits

- **Docker is still the runtime.** The shell hides it, but it does not bundle the engine.
- **No code signing.** Windows SmartScreen will warn on an unsigned installer.
- **No auto-update.** The check is manual and only reports.
- **Fixed ports** 3010/8011/8002 mean one desktop instance and one self-host instance cannot
  share a machine at the same time.
- **`data_home` still reports `server`.** The folder holds Postgres, Redis and MinIO data;
  the SQLite/folder device adapter is still open.
- **The installer is large** because it carries the source needed to build the images.
