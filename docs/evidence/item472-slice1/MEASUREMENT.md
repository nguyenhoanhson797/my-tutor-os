# Item 472 slice 1 — measurement design (not yet run)

Status: **designed, not run.** Code and tests are committed; the heavy slot
(install + tests/typecheck/lint + one production build + browser evidence)
and the later non-QA seeded full-stack pass run only on explicit coordinator
go. Numbers below marked BEFORE are from the existing audits, not new runs.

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
