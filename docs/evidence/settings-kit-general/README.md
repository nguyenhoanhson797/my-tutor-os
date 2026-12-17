# General on the shared settings kit — capture command sheet (item 486 prep)

Status: **prep only, pending heavy-slot GO.** Nothing here has been run against a
build yet and this file carries no measured results; the screenshots and
`capture-record.json` land in this folder only after a GO run.

PR #514 (`nguyenhoanhson797/item78-shared-settings-kit`), General page
`/settings/general` on the shared kit shell.

## Files

- `capture-general.mjs` — the harness (Node ESM, repo-local; only Node built-ins
  plus `playwright-core` / `@playwright/test` / `playwright` resolved from
  `monolith/application/web/node_modules` at runtime).
- `README.md` — this command sheet.

Produced by a GO run (not committed by the prep step):

- `general-kit-1440-light.png`, `general-kit-1440-dark.png` (1440x900)
- `general-kit-390-light.png`, `general-kit-390-dark.png` (390x844)
- `capture-record.json` — HEAD SHA, every gate sample, per-capture assertions,
  mocked request log, console/page errors, `capturedAt` + `capturedAtRamGB`,
  file sizes, teardown state.
- `build.log` (and `install.log` when `--install` actually ran `npm ci`).

## Commands (from the repo root)

```sh
# Gate sanity check: samples once, prints GO/PENDING + sample JSON, writes nothing,
# starts nothing. Exit 0 = GO, exit 3 = PENDING.
node docs/evidence/settings-kit-general/capture-general.mjs --dry-run

# The GO run on the heavy slot:
node docs/evidence/settings-kit-general/capture-general.mjs --install --build

# Reuse an existing install + build (exits 2 if web/node_modules/next or
# .next/BUILD_ID is missing):
node docs/evidence/settings-kit-general/capture-general.mjs --skip-build
```

Options: `--web-root <dir>` (default `monolith/application/web`),
`--timeout-ms <n>` (page wait, default 60000), `--build-timeout-ms <n>`
(default 1200000), `--install-timeout-ms <n>` (default 1200000).

Exit codes: `0` all four captures passed every assertion; `3` PENDING (gate);
`1` harness/assertion failure; `2` missing prerequisite (`node_modules/next`,
build output, Playwright module, npm launcher, or `--build` + `--skip-build`).

## Gate contract (same as item 253 `measure.mjs`)

- Hidden `pwsh -NoProfile -NonInteractive -Command` querying
  `Win32_OperatingSystem.FreePhysicalMemory` and `Win32_Process` node.exe
  `CommandLine`; PASS only when `freeRamGB >= 3.0` and no foreign heavy node
  job: production build (`next build` / `scripts/build.mjs`), `npm ci`
  (`npm-cli.js ci`), `vitest`, or dev server (`next dev` / `next-server` /
  `scripts/dev.mjs`). Only the harness's own PIDs and their subtree are
  excluded. If the CIM query fails the gate fails closed (PENDING).
- Prints `GO stage=... freeRamGB=... heavy=...` or `PENDING ... Sample: {json}`.
- Runs before install, before build, before serve, before browser launch, before
  each capture starts, and again immediately before each screenshot (that
  sample is stored as `capturedAt` / `capturedAtRamGB`; below 3.0 GB =>
  PENDING, exit 3, no screenshot taken). On PENDING nothing further starts.

## Spawns and teardown

- Every child is hidden (`windowsHide: true`).
- Install: `C:/nvm/v24.14.0/node.exe C:/nvm/v24.14.0/node_modules/npm/bin/npm-cli.js ci --legacy-peer-deps`
  in `web/` only when `web/node_modules/next` is missing (never `npm.cmd` or
  `cmd.exe`); output to `install.log`.
- Build: `node scripts/build.mjs` in `web/`, output to `build.log`.
- Server: `node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port <ephemeral>`
  with `MYTUTOROS_API_BASE_URL=http://127.0.0.1:9`, `NEXT_TELEMETRY_DISABLED=1`,
  after verifying the port is free.
- Browser: headless Chromium only (`headless: true`); a fresh context per
  capture (`deviceScaleFactor: 1`, `locale: "en"`, `colorScheme: "light"` — the
  dark frames are reached by driving the UI, not by device prefs).
- Teardown in `finally`: `browser.close()`, hidden
  `taskkill /PID <serverPid> /T /F`, port-free poll, and a residual sample that
  checks no heavy node job and no node process at the server PID remain.

## API seeds (dummy fixtures only; no real account, key, or backend)

`page.route("**/api/**")` fulfils every API call in the browser:

| Method + path | Answer |
|---|---|
| `GET /api/v1/auth/session` | 200 session fixture (`csrf_token: "seed-csrf"`) |
| `GET /api/v1/ui/context` | 200 uiContext fixture |
| `GET /api/v1/ui/preferences` | 200 `{ preferences: null }` (fresh account: device default light / "pop") |
| `PUT /api/v1/ui/preferences` | 200 `{ preferences: <echo of request body> }` |
| `GET /api/auth/status` | 200 `{ enabled: false, authenticated: false }` |
| `GET /api/settings` | 404 JSON (product backend mounts no legacy settings service) |
| `PUT /api/settings/ui` | 404 JSON (UI save falls through to `/api/v1/ui/preferences`) |
| anything else under `/api/**` | 404 JSON `{ code: "not_found", ... }` |

Every mocked request (`method`, `path`, `status`, plus the PUT body when
present) is logged to `capture-record.json` under the capture's `requests`.

Console policy: any page error or console error fails the capture, except the
browser's own `Failed to load resource ... 404` notice for one of our mocked
404 `/api/**` paths (kept in `consoleErrors` with `expectedNetwork404: true`,
never counted as an app error).

## What each capture asserts

1. `h1` "General" + description "How the app looks and talks."; section
   headings `Language` and `Appearance`; `Advanced` toggle
   (`aria-controls="settings-advanced-general"`) present with
   `aria-expanded="false"` and the panel unmounted; no `Expert` toggle on
   General.
2. Exactly one theme tile `button[aria-pressed="true"]` (inside the Appearance
   section) and its label is the active theme ("Pop" on the fresh account); the
   `Mode` radiogroup exposes `Light` / `Dark` / `Match system` with `Light`
   checked.
3. Load state: `html[data-mode="light"]` after load, clean toolbar (no
   `[data-tour="tour-actions"]`, no "Apply changes", no "Unsaved changes").
4. Advanced drive: click -> `aria-expanded="true"`, panel shows "Syntax theme",
   code-block controls (Show line numbers + Wrap long lines switches,
   syntax-theme combobox, `.md-code-block pre` preview) -> click again ->
   `aria-expanded="false"`, panel unmounted.
5. Dark captures: click the `Dark` radio in the `Mode` radiogroup -> toolbar
   shows role `status` "Unsaved changes" + button "Apply changes" -> click
   "Apply changes" -> `html[data-mode="dark"]`, status toast "Applied",
   `PUT /api/v1/ui/preferences` called once with `color_mode: "dark"`, toolbar
   back to clean (toast cleared), `Dark` radio checked.
6. Capture frame: `Advanced` collapsed, `[data-settings-scroll].scrollTop === 0`,
   `document.documentElement.dataset.mode === "light"|"dark"`, no horizontal
   overflow (`documentElement.scrollWidth <= innerWidth + 1` and
   `[data-settings-scroll].scrollWidth <= clientWidth + 1`),
   `[data-testid="web-build-stamp"]` `data-build-commit` equals the first 12
   chars of `git rev-parse HEAD` (full SHA recorded), free RAM >= 3.0 GB,
   screenshot written (`fullPage: false`) with its byte size recorded.

## Risks for the GO slot

- `npm ci` needs registry access or a warm npm cache (the box has no
  `web/node_modules/next` and no `.next` right now).
- `next build` runs `next/font/google`; it needs font downloads or cache.
- Playwright's Chromium binary must already be installed in the Playwright
  browser cache for the account running the harness.
- Selectors were checked statically against the PR head sources and
  `locales/en/{settings,app}.json`; none were exercised in a browser yet.
