# Item 472 slice 2 (CTO item 472 / tutor-ui item 484) — lesson reads 10+n → 3, hover prefetch

Self-judge of the heavy-slot pass on this branch
(`nguyenhoanhson797/item472-slice2-lesson-reads`, rebased onto origin/main
`1679830384a82ec2ac4f4a517ea463d60c76f265`; the PR names the final head).

## What changed

| Area | File | Behavior |
|---|---|---|
| Backend | `mytutoros/platform/learning/lesson_bootstrap.py` (new) | `GET /enrollments/{id}/lessons/{lessonId}/bootstrap` answers `enrollment`, `release`, `lesson`, `attempts`, `notes`, `thread`, `lesson_settings` in one request, calling the same services their standalone routes call (auth scoping and per-domain 404s cannot drift). Always 200 with every key; a failing domain answers its fallback. |
| Backend | `mytutoros/platform/learning/router.py` | Registers the route on the learning domain (same `get_actor` auth as every learning read). |
| Client | `features/learner-home/lessonBootstrap.ts` (new) | One read per lesson: in-flight requests shared, finished reads reused for a page-load window, "no such route" remembered, `readLessonBootstrap` for a single section. |
| Client | `features/player/useLessonSession.tsx` | The session reads the aggregate first (enrollment/release/reader/attempts/notes); the previous individual reads remain only as the fallback. Notes for every block are settled from the aggregate (note record or empty note), so per-block note reads are gone on the modern path. |
| Client | `features/tutor/useLessonThread.ts`, `features/tutor/useLessonSettings.ts` | Their reads ride the same aggregate; save paths unchanged (`PUT /lesson-settings`, `PUT /progress`, `POST /attempts`, `PUT /notes/{block}`). |
| Prefetch | `features/player/useLessonPrefetch.ts` (new) | Hover (120 ms debounce) or keyboard focus warms that lesson's bootstrap, once per lesson, never for the open lesson, never on a device without hover. Wired to outline rows (`OutlineRow`/`LessonOutline`), the Guided map and the thread's closing next-lesson link. |
| Evidence | this folder | `MEASUREMENT.md` (contract + expected counts), `browser-evidence.mjs`, `browser-evidence.json`, screenshots. |

## Read counts to first content (measured)

Method: production build artifact, hidden `next start` on loopback, headless Chromium,
every `/api/**` request fulfilled by Playwright seeds; count of `/api/v1/*` requests between
navigation and the lesson's first content (`Two plus two is four.` visible). Same method
for before and after; the BEFORE numbers are the source-predicted waterfall from the
dispatch/audit (the pre-slice page), the AFTER numbers are this run.

| Path | Requests | Exact URLs |
|---|---:|---|
| BEFORE (main before slice 2) | **8+n (≥9; audit 10+n)** | `/ui/bootstrap` + `/agent/status` + `/enrollments/{id}` + `/releases/{rid}` + `/enrollments/{id}/lessons/{lid}` + `/attempts?lesson_id=…` (quizzes) + n × `/notes/{block}` + `/lesson-settings` (+ `/agent/lesson-threads/…` on Guided) |
| AFTER modern, desktop 1440×900 | **3** | `GET /api/v1/ui/bootstrap` ×1, `GET /api/v1/enrollments/enrollment-1/lessons/lesson-1/bootstrap` ×1, `GET /api/v1/agent/status` ×1 |
| AFTER modern, mobile 390×844 | **3** | same three, same counts |
| AFTER aggregate-fallback (route 404s), both widths | 9 | the three above plus `GET /enrollments/enrollment-1`, `GET /releases/release-1`, `GET /enrollments/enrollment-1/lessons/lesson-1`, `GET /enrollments/enrollment-1/attempts?lesson_id=lesson-1&limit=100`, `GET /enrollments/enrollment-1/notes/block-h1`, `GET /lesson-settings` (the thread read only mounts on the Guided face) |

No duplicate call to any URL in any scenario (`duplicates: []`); no unseeded call; every
request either is one of the three or part of the fallback table.

## Prefetch evidence (measured)

| Viewport | Hover | Repeat hover | Keyboard focus | Enter opens | Bootstrap calls for the opened lesson |
|---|---:|---:|---:|---|---:|
| desktop 1440 (hover-capable) | 1 | 1 (no duplicate) | 1 | yes | 1 total (the prefetch is reused; no second read) |
| mobile 390 (`hasTouch`, `isMobile`) | 0 | 0 | 0 | yes | 1 (the page's own read) |

`hoverCapable` was true on desktop and false on the touch context, so the guard is the
device, not the test. Screenshots: `prefetch-focus-1440.png`, `prefetch-opened-1440.png`,
`prefetch-focus-390.png`, `prefetch-opened-390.png`.

## Render and keyboard

- Both widths: status 200, the shell's `main#platform-main` present, lesson title, reading
  block and quiz block rendered, no horizontal overflow, no console or page errors, no
  unseeded calls. Screenshots `modern-1440.png`, `modern-390.png`,
  `aggregate-fallback-1440.png`, `aggregate-fallback-390.png`.
- `mainCount` is 2 on this route: the player nests its own `<main>` inside the shell's. That
  is the pre-existing layout (main and this branch both render it), recorded here rather
  than asserted away.
- Keyboard: focus on the next lesson row shows a visible focus ring, warms its bootstrap at
  once and Enter opens it with no second read (desktop table above). On the touch context
  neither hover nor focus prefetches (a tap focuses a link too, so it would double the read);
  Enter still opens the lesson.

## Route budgets (constants unchanged)

`node ./scripts/route_budgets.mjs` on this build:

| Route | KB / budget |
|---|---|
| `/learn/today` | 131 / 214 |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | 117 / 321 |
| `/settings/[section]` | 111 / 117 |
| `/discover` | 45 / 45 |
| `/create/courses/[courseId]/[tab]` | 144 / 1230 |
| `/learn/courses` | 35 / 37 |
| `/learn/progress` | 15 / 15 |
| `/learn/planner` | 63 / 65 |
| `root-app-shell` | 690 / 1369 |

All 9 rows green, no constant raised, the tight rows (`/discover`, `/learn/progress`) do
not grow.

## Checks

- Web: `npm ci` exit 0 (lockfile identical to origin/main; node_modules was absent);
  `npm run typecheck` exit 0 (it caught two real spec typing errors, fixed);
  `npm run test:node` 341/341; targeted vitest `tests/learner-home/lesson-bootstrap.spec.ts
  tests/learner-player tests/tutor` 220/220 in 16 files (one expected-list update in
  `tests/tutor/thread-view.spec.tsx` for the single aggregate probe, plus a per-iteration
  page-load reset it now needs); `npm run lint` 0 errors, 111 pre-existing warnings, none in
  the changed files; one production `npm run build` exit 0 and `npm run perf:check` green.
- Full `test:unit`: 2634/2634 passed in 237 files (`vitest run`, this machine).
- Backend: `ruff check` and `ruff format --check` clean on the changed Python;
  `python -m compileall` clean. The new pytest file
  (`tests/platform/learning/test_lesson_bootstrap.py`) needs PostgreSQL and skips locally
  without `PLATFORM_TEST_DATABASE_URL`; CI runs it. The route auth sweep picks the new
  route up automatically and expects 401 for anonymous callers.

## RAM samples (gate 3.0 GB free)

| Stage | Free GB |
|---|---:|
| before `npm ci` | 6.041 |
| after `npm ci` | 5.808 |
| before typecheck | 5.907 |
| before lint | 6.263 |
| before build | 6.297 |
| before browser evidence | 6.322 |
| before full unit suite | 6.329 |

## Deviations and limits

- Seed-mocked API: no real backend, database or Docker stack was started, so this proves the
  client's request counts and rendering against the contract, not server latency.
- The rebase onto origin/main stopped once, on `LessonExperience.tsx`: main (PR-C's face
  split) had rewritten the surrounding function. Resolved by keeping main's version and
  applying only the settings scope (`useLessonSettings(undefined, { enrollmentId, lessonId })`),
  since main no longer uses `t` there. Prep's 0-conflict estimate missed this one hunk.
- The aggregate-fallback screenshots are the same lesson drawn from individual reads; the
  modern and fallback captures are byte-identical because the seeded data is.
- Teardown: the hidden `next start` of the evidence run is killed by the script itself
  (`child.kill`) and the browser closed; the full-suite and build processes exited before
  this commit. Ports of the run (65006) are released; final RAM sample below.
