# General on the shared settings kit — driven-render evidence (item 486, PR #514)

Measured run: **2026-12-17T18:18Z → 18:59Z UTC** (local 2026-12-18, 01:18–01:59) at local head
`080d902686318ba31e9d0c6609c245be278adc41` (PR #514 branch
`nguyenhoanhson797/item78-shared-settings-kit`), on the box after the CTO opened the
heavy slot. Four driven renders of `/settings/general` on the shared settings-kit shell,
all four passing every assertion.

## Files

- `capture-general.mjs` — the harness (Node ESM; Node built-ins plus
  `playwright-core` from `monolith/application/web/node_modules`).
- `general-kit-1440-light.png`, `general-kit-1440-dark.png` (1440×900)
- `general-kit-390-light.png`, `general-kit-390-dark.png` (390×844)
- `capture-record.json` — HEAD SHA, every gate sample, per-capture assertions,
  mocked request log, console/page errors, `capturedAt` + `capturedAtRamGB`, file
  sizes, teardown state, and (added post-run) the agent's `visualSelfJudge`.
- `install.log` — `npm ci --legacy-peer-deps` output; `build.log` — `scripts/build.mjs` output.

## The measured command

```sh
# From the repo root, on the heavy slot:
node docs/evidence/settings-kit-general/capture-general.mjs \
  --install --build --install-timeout-ms 5400000
```

`--install-timeout-ms 5400000` (90 min) was needed on this box: the first GO attempt
used the harness default (20 min) and was killed at `stage=install` while `npm ci` was
still downloading 3,600 tarballs; the second attempt completed the same `npm ci` in
22.6 min. The harness itself is unchanged from that run. Reuse without a rebuild:

```sh
node docs/evidence/settings-kit-general/capture-general.mjs --skip-build
```

Gate-only sanity check (starts nothing, writes nothing): `--dry-run`
(exit 0 = GO, exit 3 = PENDING).

Exit codes: `0` all four captures passed every assertion; `3` PENDING (gate);
`1` harness/assertion failure; `2` missing prerequisite.

## Gate samples (exact, from `capture-record.json`)

Contract: hidden `pwsh -NoProfile -NonInteractive -Command` querying
`Win32_OperatingSystem.FreePhysicalMemory` + `Win32_Process` node.exe `CommandLine`;
PASS only when `freeRamGB >= 3.0` and no foreign heavy node job (production build,
`npm ci`, `vitest`, dev server), excluding only the harness's own PID tree.

| Stage | At (UTC) | freeRamGB | heavy |
|---|---|---|---|
| install | 2026-12-17T18:18:22.101Z | 3.80 | 0 |
| build | 2026-12-17T18:40:59.572Z | 3.81 | 0 |
| serve | 2026-12-17T18:54:58.009Z | 4.88 | 0 |
| browser | 2026-12-17T18:55:00.293Z | 4.76 | 0 |
| capture 1440-light (start) | 2026-12-17T18:55:17.207Z | 4.83 | 0 |
| **1440-light pre-screenshot** | **2026-12-17T18:56:20.028Z** | **4.64** | 0 |
| capture 1440-dark (start) | 2026-12-17T18:56:20.809Z | 4.74 | 0 |
| **1440-dark pre-screenshot** | **2026-12-17T18:57:27.185Z** | **4.71** | 0 |
| capture 390-light (start) | 2026-12-17T18:57:27.848Z | 4.82 | 0 |
| **390-light pre-screenshot** | **2026-12-17T18:58:30.545Z** | **4.70** | 0 |
| capture 390-dark (start) | 2026-12-17T18:58:31.204Z | 4.80 | 0 |
| **390-dark pre-screenshot** | **2026-12-17T18:59:37.574Z** | **4.69** | 0 |

`foreignNode=4` in every sample: the same non-heavy processes (PuckAntd dev, my-hub-os
vite, hub desktop gateway ×2), PIDs 23496/14776/12204/15844.

## What produced the renders

- Install: `C:/nvm/v24.14.0/node.exe …/npm/bin/npm-cli.js ci --legacy-peer-deps` in
  `web/` (hidden; 1,205 packages added, 22.6 min). Build:
  `node scripts/build.mjs` (hidden; 14.0 min incl. 5.4 min TypeScript; build id
  `woCFan5iv1doG5KND6LWR`; build stamp `1.7.0 · 080d90268631`).
- Server: hidden `next start --hostname 127.0.0.1 --port 57862` (ephemeral, verified
  free) with `MYTUTOROS_API_BASE_URL=http://127.0.0.1:9` and
  `NEXT_TELEMETRY_DISABLED=1`. No backend was contacted.
- Browser: headless Chromium only (`playwright-core`, 143.0.7499.4), fresh context per
  capture (`deviceScaleFactor: 1`, `locale: en`, `colorScheme: light`); the dark frames
  come from driving the real Mode → Dark → Apply changes path, not device prefs.
- Teardown: `browser.close()`, hidden `taskkill /PID 6028 /T /F`, port 57862 verified
  free, no node process left at the server PID, no foreign heavy job.

## API seeds (dummy fixtures only; no real account, key, or backend)

| Method + path | Answer |
|---|---|
| `GET /api/v1/auth/session` | 200 session fixture (`csrf_token: "seed-csrf"`) |
| `GET /api/v1/ui/context` | 200 uiContext fixture |
| `GET /api/v1/ui/preferences` | 200 `{ preferences: null }` (fresh account → device default light / "pop") |
| `PUT /api/v1/ui/preferences` | 200 `{ preferences: <echo of request body> }` |
| `GET /api/auth/status` | 200 `{ enabled: false, authenticated: false }` |
| `GET /api/settings` | 404 JSON (product backend mounts no legacy settings service) |
| `PUT /api/settings/ui` | 404 JSON (UI save falls through to `/api/v1/ui/preferences`) |
| anything else under `/api/**` | 404 JSON `{ code: "not_found", ... }` |

The dark captures' request log shows the intended round trip:
`PUT /api/settings/ui → 404`, then `PUT /api/v1/ui/preferences → 200` with
`color_mode: "dark"`.

## Per-capture results

| Capture | Viewport | Mode | Assertions | bytes | capturedAt (UTC) | capturedAtRamGB |
|---|---|---|---|---|---|---|
| `general-kit-1440-light.png` | 1440×900 | light | 19/19 | 82,690 | 2026-12-17T18:56:20.028Z | 4.64 |
| `general-kit-1440-dark.png` | 1440×900 | dark | 22/22 | 90,474 | 2026-12-17T18:57:27.185Z | 4.71 |
| `general-kit-390-light.png` | 390×844 | light | 19/19 | 37,310 | 2026-12-17T18:58:30.545Z | 4.70 |
| `general-kit-390-dark.png` | 390×844 | dark | 22/22 | 42,043 | 2026-12-17T18:59:37.574Z | 4.69 |

Every capture asserted: `h1` "General" + "How the app looks and talks."; section
headings `Language` / `Appearance`; `Advanced` toggle
(`aria-controls="settings-advanced-general"`) present, `aria-expanded="false"`, panel
unmounted; no `Expert` control; exactly one pressed theme tile (`Pop`) inside
Appearance; `Mode` radiogroup with `Light` / `Dark` / `Match system`, `Light` checked on
load; Advanced expand → "Syntax theme" + both code-block switches + syntax-theme
combobox + code preview → collapse; light: `html[data-mode="light"]` and a clean
toolbar with no preferences PUT; dark: `Dark` → toolbar `role=status` "Unsaved changes"
+ "Apply changes" → apply → `html[data-mode="dark"]`, "Applied" toast, exactly one
`PUT /api/v1/ui/preferences` with `color_mode: "dark"`, toolbar back to clean,
`Dark` checked; at the frame: `Advanced` collapsed, `[data-settings-scroll].scrollTop
=== 0`, expected `data-mode`, no horizontal overflow (`documentElement.scrollWidth
1440 ≤ 1440 + 1`, `390 ≤ 390 + 1`; settings pane `1125 ≤ 1125`, `380 ≤ 380`),
`[data-testid="web-build-stamp"]` `data-build-commit` = `080d90268631` (first 12 of
HEAD), RAM ≥ 3.0 GB, PNG written; no page errors and no unexpected console errors.

## Self-judge (agent visual review of the four PNGs)

Reviewed at full size after the run. Structure is the kit shell: product top bar,
settings sidebar (desktop) or "Back to app" + menu (390), page header, hairline
sections, and the collapsed Advanced row at the bottom of the visible page.

| Image | Verdict | What I see |
|---|---|---|
| `general-kit-1440-light.png` | **pass** | Light canvas, dark text; "General" + "How the app looks and talks."; Language with both selects on "English"; Appearance with 4 tiles (Pop, MyTutorOS, Friendly, High contrast), Pop selected (check + strong border); Mode shows Light selected; Advanced row collapsed with summary "Code blocks, conversation starters, network, and proxy"; no Expert row; no bottom toolbar; nothing cut off or overflowing. |
| `general-kit-1440-dark.png` | **pass** | Same layout on a dark canvas with readable secondary text; all four tile previews painted in their dark sets; Mode shows Dark selected; no unsaved toolbar; the top bar's search/Account controls keep their light brand styling by design. |
| `general-kit-390-light.png` | **pass** | Mobile shell (no sidebar, "Back to app" + menu); header and description wrap cleanly; Language rows stack with full-width selects; Appearance shows a 2-column tile grid with Pop selected. The 844 px frame ends mid-Appearance, so Mode and the Advanced row are below the fold (page scrolls normally; not clipped, no horizontal overflow). |
| `general-kit-390-dark.png` | **pass** | Dark equivalent of the above; headings and body text stay legible, tile previews dark, Pop selected. Same expected below-fold cut at 844 px. |

Honest notes, none a defect: (1) the 390 frames are the first 844 px of a longer page,
so Mode/Advanced are not visible in them — the DOM assertions cover their state;
(2) the 1440 frames show the settings pane's stable scrollbar gutter as a narrow strip
at the right edge; (3) `GET /api/v1/notifications` and `/notifications/unread-count`
are not seeded, so they answer the mock's 404 and Chromium logs a "Failed to load
resource … 404" console line for them (recorded as `expectedNetwork404`, alongside the
intended `/api/settings` and `/api/settings/ui` 404s). No page errors occurred.

## Risks / limitations actually seen

- Install is the long pole on this box: 22.6 min for `npm ci` (cold cache, ~1 MB/s
  registry link) and it exceeds the harness's 20-minute default install budget — run
  with `--install-timeout-ms 5400000` as above. The npm cache is now warm.
- Build is 14 min (3.1 min compile + 5.4 min TypeScript) against the harness's
  20-minute default build budget: comfortable but not generous.
- `npm ci` reported 36 audit findings (16 moderate, 18 high, 2 critical) from the
  registry audit; that is dependency-audit noise for this evidence run, not a finding
  about PR #514, and nothing in this run changed dependencies.
- Data comes from dummy seeds only: the session is a fixture, `/api/settings` and
  `/api/settings/ui` answer 404 by design, and the account preferences are empty, so
  the frames show the fresh-account device defaults (theme Pop, light mode). Nothing
  about a real account, backend, or production data was exercised.
- The build stamp proves the bundle came from local head `080d9026` (the prep commit);
  this commit only adds evidence files and does not change the app, so the rendered
  General page is identical at the new head.
