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
- Today dashboard: 1 aggregate request (`GET /me/today`, once the backend
  route lands) + 1 pin-dependent `/agent/status` = 2, vs 9+n before.
  Until the backend route exists the client falls back to the individual
  reads (9+n + at most one 404 per page load) — that fallback count is the
  honest pre-backend number and must be reported as such, not as the
  after number.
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

## Backend contract still needed (Today aggregate)

`GET /api/v1/me/today` returning the exact shape documented in
`monolith/application/web/features/learner-home/todayAggregate.ts`
(per-panel nulls, releases keyed by id, standalone limits). Not implemented
in this slice: the route composes nine domains plus per-release resolution,
which is not a small backend change; the client contract and fallback are
in place so the backend slice is a drop-in.
