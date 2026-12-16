# Item 474 PR-A evidence — item 483 (settings payload + request hygiene)

Branch: `nguyenhoanhson797/item474-pra-settings-hygiene` · PR: https://github.com/nguyenhoanhson797/my-tutor-os/pull/518
Base: `origin/main` @ `1250877d` (PR #512 merged). Commits: `c52cfc9d` (main change, rebased), `0734c3f3` (prism-light/python ambient types), `5cad48b8` (enrollments cache out of discover initial JS), `fb234df0` (lazy shared read cache on learner surfaces), `103e8320` (ruff format).

All numbers below are measured on this machine unless marked as the dispatch baseline. No route-budget constant was changed (`route_budgets.mjs` diff is empty); PR-B files were not touched.

## Before / after — General settings payload

Dispatch baseline (pre-PR-A production build): General settings static extra vs shell = **+836.1 KB raw / +259.8 KB gz** (RichCodeBlock lazy chunk 621.6 KB raw / 222.0 KB gz + General page extras 214.5 KB raw / 37.8 KB gz). Target: <100 KB raw extra.

After (`measure-chunks.mjs` on the PR-A production build, `chunk-metrics.json`):

- Preview (RichCodeBlock wrapper) chunk: **4.7 KB raw total** (was a 621.6 KB lazy chunk).
- Theme style chunks are now 43 separate lazy chunks totalling 146.5 KB raw; only the default `one-dark` style ships statically with the preview, the other 45 load on demand when the picker selection changes.
- Route budget row `/settings/[section]`: **111 KB / 117 KB** (was within ~3% of the cap with the full payload in the route graph).

Before screenshots were not re-captured (no baseline build in this slot); the before/after above is quantitative from the dispatch baseline vs `chunk-metrics.json`. The after-screenshot capture (`browser-evidence.mjs`, seed-mocked `/api`, no owner data) is included in this directory; its run is pending the ≥3.0 GB RAM gate (see "Not verified") — `screenshots/` fills on that run.

## Serial RTT removed (settings loader)

Before: `GET /api/settings` (404 on legacy-absent) **then** `GET /ui/preferences` — two serial round trips on the legacy path.
After: the settings probe and `loadUiPreferences()` start in parallel; the legacy path reuses the already-started promise. **One serial RTT saved** on the legacy-absent path. Covered by `tests/settings/settings-legacy-absent.spec.tsx` (11 tests, passing).

## Request-count reductions (unit-verified)

- **Enrollments duplicate reads:** concurrent callers share one in-flight request; a summary read seeds the plain list cache, so Today → Discover/My courses no longer repeats `/enrollments`. `tests/shared/reads-cache.spec.ts`: summary + list = **1 fetch** (`/enrollments?summary=true&limit=100`); after enroll invalidation the next list refetches exactly once. Enroll-only surfaces (`loadList: false`) issue **0** list reads (`tests/market-catalog-enrollments.spec.tsx`).
- **Quiz attempts N→1:** the player issues **one** lesson-wide `GET /enrollments/{id}/attempts` (new optional `block_id`; omitted = lesson-wide, delayed feedback resolved per attempt row) instead of one request per quiz block. Player specs pass.
- **Build reads/poll:** `fetchLatestBuild` is deduped across the studio entry and build pill (**1 fetch** for concurrent + cached repeat, `reads-cache.spec.ts`); `useCourseBuild` polls events only, once per tick, stops on terminal state or a short page (<200; server `PAGE_SIZE = 200` in `mytutoros/platform/agent/events.py`). `tests/studio-build/course-build-poll.spec.tsx` passes.
- **Releases read-once:** `fetchRelease` uses `ttlMs: Infinity` — repeat calls past the 30 s TTL still total **1 fetch** (`reads-cache.spec.ts` fake-timer test).

## Route budgets (production build + `perf:check`, constants unchanged)

Build 1 (before the two lazy-loading fixes): discover **47/45 FAIL**, progress **16/15 FAIL** — the shared cache modules landed in those routes' initial chunks (measured exactly: discover 47,750 B needed ≤46,591 B; progress 16,689 B needed ≤15,871 B). Fix: enrollments module and shared read cache are `import()`-loaded lazily by the market hook / learner-home API, keeping behavior and tests intact.

| Route | Build 1 | Build 2 | Final local | CI (PR #518) | Budget |
|---|---|---|---|---|---|
| /learn/today | 135 | 134 | pending gate | pass | 214 |
| lesson | 255 | 255 | pending gate | pass | 321 |
| /settings/[section] | 111 | 111 | pending gate | pass | 117 |
| /discover | **47 FAIL** | 45 | pending gate | pass | 45 |
| builder | 1210 | 1209 | pending gate | pass | 1230 |
| /learn/courses | 34 | 34 | pending gate | pass | 37 |
| /learn/progress | **16 FAIL** | **16 FAIL** | pending gate | pass | 15 |
| /learn/planner | 64 | 63 | pending gate | pass | 65 |
| root-app-shell | 687 | 687 | pending gate | pass | 1369 |

Exact bytes (route-size probe): build 2 discover = 46,560 B (44 KB-name 45 after rounding; threshold 46,591 B — **31 B of slack**); build 2 progress = 16,215 B (threshold 15,871 B).

Deviation from the one-build plan: three local production builds were needed — build 1 exposed the two budget busts, build 2 fixed discover, build 3 (final learner-surface lazy loading) verifies progress locally. CI's Web build job (build + `perf:check`) is green on the final head and is the authoritative budget signal; local build 3 numbers are recorded here when the RAM gate allows.

## Checks (local, hidden spawns)

- `npm ci` exit 0 (1,205 packages). `test:node` exit 0. `lint` exit 0 (110 warnings, 0 errors). `typecheck` exit 0.
- Full `test:unit`: 2,291/2,294 passed; 3 failures were RAM-starvation timeouts (agent-activity perf p99, antd-selectors hook timeout, focus-ring timeout) — each passes on targeted rerun; 7 starved files verified in batches. Our core specs (reads-cache 5, market enrollments 2, course-build poll 1, settings legacy-absent 11, agent-home 37, home-cards, courses) all pass.
- Backend: `py_compile` clean; CI backend shards (incl. the new lesson-wide attempts persistence tests) all pass; the one initial CI failure was ruff formatting in the new test, fixed in `103e8320`.
- Logs (as `.txt`, since `*.log` is git-ignored repo-wide): `build*.txt`, `perf-check*.txt`, `test-unit.txt`, `test-node.txt`, `lint.txt`, `typecheck.txt`, `reads-cache.txt`, `market-enrollments.txt`, `agent-home.txt` in this directory.

## Browser evidence + keyboard self-test

`browser-evidence.mjs` (hidden `next start`, headless Chromium, seed-mocked `/api/**`): captures General/Discover/MyCourses at 1440 + 390, Advanced-expand and syntax-preview shots, settings parallel-RTT timing fields, and a keyboard test (Tab to the Syntax theme control). **Pending-once:** the run requires the ≥3.0 GB free-RAM gate before the browser spawn; free RAM stayed at 0.7–2.9 GB through the closing window (gate-waiter PID 14772 stopped without spawning), so no screenshots or keyboard result are claimed here. The script is committed ready to run.

## Self-judge

- Payload goal met by measurement (preview chunk 621.6 KB → 4.7 KB raw; settings row 111/117 with themes lazy).
- Request hygiene met by unit-verified counts (enrollments dedupe/seed, attempts N→1, build events-only poll, release read-once, settings RTT parallel).
- Budget goal met without touching constants, at the cost of lazy-loading two small modules; discover slack is only ~31 B, so future market-hook additions must stay lazy or move chunks deliberately. `route_budgets.mjs` hardening is deferred again (script unchanged); the fragility it would address (rounding + intersection shell) is real but out of PR-A scope.
- Risks accepted: lazy `import()` of the cache adds a microtask/chunk fetch before the first aggregated read (already async panel fetches); single-map cache seeding wins over a concurrent in-flight plain-list read in a rare race (same data, summary superset).

## Not verified

- Before-screenshots (no baseline build in slot); quantitative before/after only.
- Real-owner-data flows (evidence used seed mocks only, per dispatch).
- Backend persistence tests against a real PostgreSQL locally (no test DB in slot); CI shards exercised them.
- Local build 3 / browser pass pending the ≥3.0 GB free-RAM gate at time of writing (CI Web build already green on this head).

## Hidden-spawn / RAM record

Heavy jobs ran hidden only (`Start-Process -WindowStyle Hidden` runners; evidence server `windowsHide: true`, Chromium `headless: true`), own PIDs only, no competing build touched. Free-RAM samples: gate abort 2.80 GB (first ci spawn, nothing installed) → ci spawn 3.43 GB → build 1 spawn 4.44 GB (internal 4.37 GB) → build 2 spawn 3.71 GB (internal 4.12 GB); ci/build/browser spawns required ≥3.0 GB immediately before spawn, else pending.
