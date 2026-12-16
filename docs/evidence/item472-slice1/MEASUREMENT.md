# Item 472 slice 1 — measurement design + heavy-slot results

Status: **measured on this machine in the 16:17 local heavy slot** (install +
tests/typecheck/lint + production build + route budgets + headless browser
evidence; see `README.md` for the self-judge and deviations). The seeded
full-stack pass below remains a later explicit non-QA slot. Numbers marked
BEFORE are from the existing audits, not new runs.

## Counting method (same before and after)

- Browser: headless Chromium (`headless: true`), fresh profile per run,
  production build artifact server on loopback. Resource/network log via
  Playwright/CDP: every `/api/v1/*` request recorded with path, start offset
  from navigation, status. Count = number of API requests issued between
  navigation commit and first content paint of the surface under test
  (shell content for bootstrap; Today cards for the dashboard), excluding
  retries that are part of the ladder under test (counted separately).
- Viewports: 1440 and 390, screenshots of shell + Today surfaces; keyboard
  self-test: Tab reaches Search/Account, menu opens with keyboard, focus
  visible, no focus loss on Today composer mount.
- Route budgets: official `node ./scripts/route_budgets.mjs` rows for
  `/learn/today` and `root-app-shell` before/after (budgets unchanged).

## BEFORE (source + offline measured, item 467)

- Gate: serial `/auth/session` then `/ui/context`; offline outage showed
  GateNotice at 35,818 ms after 9 HTTP-500 calls (8 session-ladder attempts
  in the old ladder + 1 context). PR1 already bounded the ladder to
  [0, 400, 1200] with the connection card at ~1.6-2 s.
- Today: 18+ source-predicted requests (9 dashboard reads + per-enrollment
  `/releases/{id}` + `/agent/status` + onboarding 2 + conversations +
  models/settings + optional thread). `/learn/today` cold JS 657.9 KB
  transfer / 2096.6 decoded (offline build 051ca79a).

## AFTER (expected, to be measured in the heavy slot)

- Gate: 1 bootstrap request (`GET /ui/bootstrap`) replacing the serial
  pair for signed-in shells; anonymous shells still 1 request (session
  only, context null, no `/ui/context` read). Outage: same bounded ladder
  [0, 400, 1200] on bootstrap, then connection card; no `/ui/context`
  attempt while loading/anonymous/failed.
- Today dashboard: 1 aggregate request (`GET /me/today`, live on main since
  PR #516 / merge c5343a41) + 1 pin-dependent `/agent/status` = 2, vs 9+n
  before. A pin change or a `probe_pending` answer can add agent-status
  retries by design; those are counted and reported separately, never
  silently folded into the dashboard claim. The client keeps its
  shape-validated individual-read fallback for older servers (aggregate
  404), aggregate errors, and non-contract bodies; with the backend on
  main the expected measured dashboard count is 2 (3 only if a pin-gated
  status re-read fires during the measurement window, which the report
  must state explicitly).
- Page-level Today reads outside the dashboard (agent home conversations,
  models, settings kind, resumed thread) are unchanged in this slice and
  are counted separately so the dashboard claim stays exact.

## Seeded full-stack pass (later explicit slot, non-QA, seed data only)

1. Disposable stack from this branch's build: seeded learner with
   enrollments (≥2 releases), goals, plan items, streak history.
2. Cold profile, 1440 + 390: navigate `/learn/today`; record waterfall,
   first-content time, request count by the method above; repeat signed-out
   `/discover` and outage (API stopped) for the gate ladder timing.
3. Compare against BEFORE table; publish screenshots + metrics.json here
   with a self-judge README. No real owner data; own PIDs only; RAM gate
   ≥3.0 GB free immediately before install/build/browser/stack stages.

## Backend status (Today aggregate)

Landed: `GET /api/v1/me/today` merged to main in PR #516 (merge commit
c5343a4120620fd03f00855625f31988eace8e2c, pinned head b736f35f) with the
exact shape documented in
`monolith/application/web/features/learner-home/todayAggregate.ts`
(all 10 keys always present, per-panel null on domain failure, always
200, releases batch-resolved and keyed by release id, standalone limits,
agent status excluded). The client in this branch is rebased onto that
main and wired to the route as its primary source; counts to report from
the heavy-slot measurement: bootstrap requests replacing the serial
session+context pair (expected 1 signed-in), and Today dashboard requests
(expected 2: aggregate + /agent/status; see AFTER above).

## Heavy-slot results (measured, 2026-12-16 local)

Production build artifact served on loopback (`next start`, hidden), headless
Chromium (`headless: true`), all `/api/**` fulfilled by Playwright seed fixtures
(no backend, database, Docker stack or owner data). Full JSON in
`browser-evidence.json`; script `browser-evidence.mjs`; captures in
`screenshots/`.

### Request counts at 1440 and 390

| Scenario (seed backend) | bootstrap | session | context | /me/today | /agent/status | dashboard aggregate+status | dashboard-only fallback reads | /learning-profile (shared page+dashboard) | /releases/* |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| modern (bootstrap 200+context, /me/today 200) | 1 | 0 | 0 | 1 | 1 | **2** | 0 | 1 | **0** |
| aggregate-fallback (/me/today 404) | 1 | 0 | 0 | 1 | 1 | 2 | 8 | 1 | **1** |
| bootstrap-404 (older shell server) | 1 | 1 | 1 | 1 | 1 | 2 | 0 | 1 | **0** |
| bootstrap-null-context (compile failed) | 1 | 0 | 1 | 1 | 1 | 2 | 0 | 1 | **0** |

Both viewports (1440x900, 390x844) measured identical request counts; all
scenarios exited `ok: true` with no unexpected console/page errors and no
horizontal overflow. The modern **no-release-reads assertion** holds:
`releaseReadCount === 0`, `dashboardOnlyFallbackCalls === 0`, `sessionCallCount === 0`,
`contextCallCount === 0`. The single `/learning-profile` call on the modern
path is `AgentHomePage`'s page-level timezone read, not a dashboard fallback
read. On the `aggregate-fallback` path the fallback issues the 8 dashboard-only
panel reads + the shared learning profile + 1 release read for the one
enrollment, plus the 1 failed aggregate probe and 1 `/agent/status` (12
dashboard requests total vs 2 on the aggregate path). `bootstrap-404` keeps the
legacy two serial reads; `bootstrap-null-context` adds only the standalone
`/ui/context` read.

First readiness (`section[aria-label="Briefing"]` after `main#platform-main`)
in the mocked local run: desktop modern 809 ms, mobile modern 650 ms (browser
scheduling on this machine, not a Core Web Vitals claim).

### Keyboard / focus self-test (both viewports)

Tab reaches Search and Account with visible focus; Account menu opens with
ArrowDown (first item focused as `menuitem`) and Escape closes back to the
Account trigger; the Today composer exists and keeps focus across a 600 ms
quiet window. Captures: `screenshots/keyboard-account-menu-1440.png`,
`-390.png`.

### Route budgets (production build, constants unchanged)

Local production build 3 (final head) with `node ./scripts/route_budgets.mjs`
(`perf-check3.txt`):

- `/learn/today` 131/214, lesson 255/321, `/settings/[section]` 111/117,
  `/discover` 45/45, builder 1204/1230, `/learn/courses` 35/37,
  `/learn/progress` 15/15, `/learn/planner` 63/65, `root-app-shell` 687/1369.
- Build 1 exposed that keeping the new bootstrap read inside
  `shared/api/platform.ts` added ~684 B to every route-group page chunk that
  bundles the platform API: `/discover` went to 47,244 B (46 KB vs 45) and
  `/learn/progress` to 16,426 B (16 KB vs 15). Fix: move `loadBootstrap` /
  `bootstrapUnavailable` into `shared/api/bootstrap.ts` (imported only by the
  shell `SessionProvider`, bundled in the shared app-shell chunk). Build 2
  cleared both rows without touching any budget constant (47,244 -> 46,534 B
  for discover). Build 3 (final) added an exported live `generation` counter in
  `shared/api/platform.ts` (+~12 B in route rows) so `invalidateSession()`
  clears in-flight bootstrap dedupe correctly; all rows stayed green.

### Checks

`npm ci` exit 0; `typecheck` exit 0; `test:node` 308/308; `lint` exit 0
(110 pre-existing warnings, 0 errors); backend `ruff check` and `ruff format
--check` clean on the changed Python files; pytest
`tests/platform/ui/test_bootstrap.py` collected 4 tests, all skipped locally
because no `PLATFORM_TEST_DATABASE_URL`/`TEST_DATABASE_URL` is configured
(owner postgres untouched per dispatch; CI runs them). Full unit run 1 had 2
failures (raw-hex comment `#516` in `todayAggregate.ts`; global fetch mock in
`tests/platform/shell-public-pages.spec.tsx` returning a bare session for
`/ui/bootstrap`) — both fixed, targeted rerun 149/149 passed. Full unit run 2
passed 2,321/2,338 with 17 timeouts (10 s per test) in 2 files
(`tests/shared-antd/antd-provider-lazy.spec.tsx`, `tests/product-shell/shell.spec.tsx`)
under local RAM pressure; `tests/product-shell/shell.spec.tsx` then exposed one
real bug in the first lazy-chunk split (pending bootstrap cache survived
`invalidateSession()` when the session stayed `null`), fixed with the exported
live generation counter; targeted rerun of `antd-provider-lazy`,
`product-shell/shell` and `api-session` passed 31/31. See `README.md` "Deviations".
