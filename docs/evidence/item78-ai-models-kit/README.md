# AI & Models on the shared settings kit — driven-render evidence (item 78, page 2)

Harness and command sheet for the four driven renders of `/settings/ai-models`
(rendered by `features/settings/sections/AgentSettingsSection.tsx`) on the
shared settings-kit shell. **Not yet measured:** the renders are produced on the
CTO/devops heavy slot, on a GO. Until then this folder holds the harness and this
sheet only; no PNG and no `capture-record.json` are checked in.

## What the page now is

One page, on the kit, page 2 of the six-page plan (step-0 memo on main,
section "Agents / AI & Models split": `/settings/agent` stays Agents, providers
live in AI & Models; item 114 scope: favourite/hide only on profile models, no
runtime panel, no service-registry order table).

- **Essentials (always visible)** — the `EnginesWorkspace` block exactly as
  before the kit: the "Tutor uses" strip, the provider rail (built-in API
  provider, saved provider profiles, detected CLI tools), and, as its API-provider
  detail, the **Provider and model** form and the write-only **Your provider key**
  card (`AgentKeyCard`: only `•••• … last4` is ever shown; no key is displayed
  or round-tripped).
- **Advanced (one click, kit `Advanced`)** — **Usage today** (`AgentUsageCard`)
  and the **Usage and spend caps, for you and this workspace** link to
  `/settings/usage-limits`. The Advanced layer keeps its children mounted
  (`keepMounted`), so the content that was on screen before the kit still
  renders and is hidden by the collapsed layer (zero height, visibility hidden)
  rather than unmounted.
- **Provider profiles / models editor** — unchanged, reached through the rail's
  detail pane (`ProviderProfileDetail`, `ProfileModelsEditor`), not rebuilt.
- **No Expert layer content**: nothing admin-gated exists on this page, so no
  Expert toggle is rendered.
- Immediate apply: the shell renders no Changed badge and no Reset; the page
  saves through "Save provider and model" and the key card, as before.
- Old links: `/settings/agent` (and the model-editor keys) already resolve to
  `/settings/ai-models` through `SETTINGS_ALIASES`; the alias map is unchanged.

## Files

- `capture-ai-models.mjs` — the harness (Node ESM; Node built-ins plus
  `playwright-core` from `monolith/application/web/node_modules`).
- On the measured run it writes beside this file:
  `ai-models-kit-1440-light.png`, `ai-models-kit-1440-dark.png` (1440×900),
  `ai-models-kit-390-light.png`, `ai-models-kit-390-dark.png` (390×844),
  `capture-record.json` (HEAD SHA, every gate sample, per-capture assertions,
  mocked request log, console/page errors, `capturedAt` + `capturedAtRamGB`,
  PNG sizes, teardown state), `install.log`, `build.log`.

## Commands (from the repo root, on the heavy slot)

```sh
# 1. Gate-only sanity check: samples once, starts/writes nothing.
node docs/evidence/item78-ai-models-kit/capture-ai-models.mjs --dry-run

# 2. Cold machine: install, build, serve, capture (hidden spawns only).
node docs/evidence/item78-ai-models-kit/capture-ai-models.mjs \
  --install --build --install-timeout-ms 5400000

# 3. Reuse an existing production build.
node docs/evidence/item78-ai-models-kit/capture-ai-models.mjs --skip-build
```

Exit codes: `0` all four captures passed every assertion; `3` PENDING (gate
below 3.0 GB free, a foreign heavy job, or no process query); `1`
harness/assertion failure; `2` missing prerequisite (`node_modules/next`, build
output, Playwright, npm launcher).

`--install-timeout-ms 5400000` (90 min): on this box a cold `npm ci` has taken
22.6 min (item #514 run) and exceeds the harness default (20 min).

## Gate

Every stage (`install`, `build`, `serve`, `browser`, each capture start and each
pre-screenshot) samples the machine with one hidden `pwsh -NoProfile
-NonInteractive` read of `Win32_OperatingSystem.FreePhysicalMemory` and
`Win32_Process` node command lines, excluding only the harness's own PID tree.
PASS requires `freeRamGB >= 3.0` and no foreign heavy node job (production
build / `npm ci` / `vitest` / dev server). Below the floor it prints PENDING with
the sample JSON, exits 3 and starts nothing further.

## API seeds (dummy fixtures only; no real account, key or backend)

| Method + path | Answer |
|---|---|
| `GET /api/v1/auth/session` | 200 session fixture (`csrf_token: "seed-csrf"`) |
| `GET /api/v1/ui/context` | 200 uiContext fixture |
| `GET /api/v1/ui/preferences` | 200 `{ preferences: null }` (no account theme/mode) |
| `PUT /api/v1/ui/preferences` | 200 echo (never called by this page; asserted 0) |
| `GET /api/auth/status` | 200 `{ enabled: false, authenticated: false }` |
| `GET /api/settings` | 404 JSON (product backend mounts no legacy settings service) |
| `PUT /api/settings/ui` | 404 JSON (legacy UI save falls through) |
| `GET /api/v1/agent/settings` | 200 agent-settings fixture: `openai` / `gpt-4.1-mini`, `agent_enabled: true`, `key_source: "user"`, `key_last4: "9f3a"`, `can_edit_settings: true` |
| `GET /api/v1/agent/usage?tz=…` | 200 usage fixture (today 1.25 USD / 4,200 tokens / 7 turns; caps 1 / 5 / 15) |
| `GET /api/v1/agent/backends` | 200 `web/tests/fixtures/agent-backends.json` (Claude Code, Codex) |
| `GET /api/v1/agent/backends/prefs` | 200 `{ prefs: {}, provider_prefs: { enabled: true, display_name: null } }` |
| `GET /api/v1/agent/providers` | 200 `{ providers: [] }` (no saved profiles) |
| anything else under `/api/**` | 404 JSON `{ code: "not_found", … }` |

No key material is seeded anywhere: the key card is told only `key_last4`.

## Dark mode

`/settings/ai-models` has no Mode control and must not write account
preferences. Dark captures seed `localStorage["mytutoros-color-mode"] = "dark"`
in a Playwright init script before `goto`, so the app's boot script
(`shared/app/ThemeScript.tsx`) paints `html[data-mode="dark"]` on first paint.
Each capture asserts `html[data-mode="dark"|"light"]` and that
`PUT /api/v1/ui/preferences` was never sent.

## Per-capture assertions (all four)

- Load settled: no "Loading settings" banner, no "Could not load the agent
  settings" alert; `GET /api/settings → 404` and `GET /api/v1/agent/settings →
  200` observed.
- Header: one `h1` "AI & Models", the description "Choose the model the tutor
  uses, connect your own provider key, and watch what it spends.", the Sparkles
  mark beside `tour-page-heading`.
- Tutor strip: `[data-tutor-strip="true"]` visible with "Tutor uses", "OpenAI"
  and "gpt-4.1-mini".
- Provider rail: headings "Built-in" / "Your providers", the API provider row,
  the seeded CLI rows; `/agent/backends`, `/agent/backends/prefs` and
  `/agent/providers` all answered 200.
- Provider and model form: `Provider` select on "openai" (options include OpenAI
  and Anthropic), `Model` on "gpt-4.1-mini", `Base URL` present, "Save provider
  and model" present. At 390 the page is list-first: the harness asserts the
  detail is hidden, clicks "Change model" and then asserts the same controls.
- Your provider key: the "Your provider key" section shows the masked key with
  last four `9f3a`; no `sk-…` text anywhere in the page.
- Agent-off callout absent (seeded `agent_enabled: true`).
- Advanced: one toggle `aria-controls="settings-advanced-ai-models"`,
  `aria-expanded="false"`, label starts "Advanced" and carries the summary
  "Usage today, spend caps, provider profiles and their models"; no Expert
  control; the collapsed panel is mounted but not visible and takes no height.
- Advanced driven open: "Usage today" heading, its description, the Spend /
  Tokens / Turns tiles and "Paid by your key" visible, and the
  "Usage and spend caps, for you and this workspace" link → `/settings/usage-limits`;
  then collapsed again (panel hidden, usage not visible).
- 390 only: reload returns to the list screen for the captured frame.
- Frame: `[data-settings-scroll].scrollTop === 0`, Advanced collapsed, expected
  `data-mode`, no staged toolbar / Apply / Changed / Reset on this page, no
  `PUT /api/v1/ui/preferences`, no horizontal overflow
  (`documentElement.scrollWidth ≤ innerWidth + 1`, settings pane
  `scrollWidth ≤ clientWidth + 1`).
- Build stamp: the element lives on General/About, not here, so the harness
  proves provenance through the server instead: the running build id from
  `.next/BUILD_ID` is the one referenced by the served `/settings/ai-models`
  HTML, and General's server-rendered `[data-testid="web-build-stamp"]`
  `data-build-commit` equals the first 12 characters of HEAD.
- RAM sampled immediately before each screenshot (≥ 3.0 GB or PENDING), PNG
  written with its byte size; zero page errors and zero unexpected console
  errors (only the intended mocked-404 network lines are allowed).

## What was run locally for this PR (not on the heavy slot)

- `node --check docs/evidence/item78-ai-models-kit/capture-ai-models.mjs`: OK.
- `--dry-run` gate sample: see the PR body (one sample, nothing started).
- Web: `node scripts/i18n_parity.mjs` (OK), `node scripts/run-node-tests.mjs`
  (318/318, includes the new `tests/ai-models-settings-page.test.ts` and the
  alias-map test), and vitest on the settings specs (agent-settings,
  settings-kit, engines-workspace, tests/settings/*). No install, build, server
  or browser stage was run here.
