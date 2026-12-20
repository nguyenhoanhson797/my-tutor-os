# Item 472 slice 2 — lesson reads 10+n → 3, and hover prefetch (design + expected counts)

Status: **code/static phase.** Backend route, client wiring, prefetch and their tests are on
this branch; every number below marked AFTER is what the heavy slot must measure, not a
measurement. Final `README.md`, `browser-evidence.json` and screenshots belong to that slot.

## What changed

1. **Backend aggregate** `GET /api/v1/enrollments/{enrollment_id}/lessons/{lesson_id}/bootstrap`
   (`mytutoros/platform/learning/lesson_bootstrap.py`, registered in `learning/router.py`).
2. **Client** `features/learner-home/lessonBootstrap.ts`: one read, one page-load reuse per
   lesson, one "no such route" memory, and `readLessonBootstrap` for a single section.
3. **Session** `features/player/useLessonSession.tsx` reads the aggregate first and keeps the
   old individual reads as its only fallback (aggregate 404 / non-contract body / failure).
   `useLessonThread` and `useLessonSettings` take their section from the same read; their
   save paths (`PUT /lesson-settings`, `PUT /progress`, `POST /attempts`, `PUT /notes/{block}`)
   are untouched.
4. **Hover prefetch** `features/player/useLessonPrefetch.ts`, wired into the outline rows
   (`OutlineRow` → `LessonOutline` `linkHandlersForLesson`), the Guided face's `LessonMap`,
   the Read face's `LessonOutlinePanel` and the thread's closing next-lesson link.

## Contract (exact, as the client is built against it)

Every key is always present. Each equals the response of the standalone route it replaces, with
the same scoping and auth; a key whose domain failed is its fallback, never a 500 for the page.

| key | source | fallback on a failing domain |
|---|---|---|
| `enrollment` | GET `/enrollments/{id}` (EnrollmentView) | refused before any panel: 404 |
| `release` | GET `/releases/{enrollment.release_id}` | `null` |
| `lesson` | GET `/enrollments/{id}/lessons/{lesson_id}` (LessonReaderView) | refused before any panel: 404 |
| `attempts` | GET `/enrollments/{id}/attempts?lesson_id=…&limit=100` `{items, next_cursor}` | `null` |
| `notes` | the learner's note records for this lesson's blocks, keyed by block id | `null` |
| `thread` | GET `/agent/lesson-threads/{id}/{lesson_id}` | `{"conversation_id": null, "turns": []}` |
| `lesson_settings` | GET `/lesson-settings` | `{"view": "lesson", "lead": "kick_off_each_lesson"}` |

- **Auth / scoping**: the route uses `get_actor` like every learning route (anonymous → 401),
  and the enrollment/lesson reads are the standalone service calls, so another learner's
  enrollment, an unknown lesson and an unknown enrollment all answer 404 `not_found`, exactly
  as the two standalone routes do. Tested in
  `tests/platform/learning/test_lesson_bootstrap.py`.
- **Notes payload**: the learner's note record for every block of this lesson that has one
  (text, reflection, bookmark — any record counts), ids scoped to this lesson's blocks, one
  query for the whole lesson. A block with no record is absent from the map, and the page
  renders it with an empty note exactly as its own read answered. Bounded by the lesson's
  blocks; it is what lets the page skip its per-block note reads.
- **Attempts**: always present; a lesson with no quiz block answers `{"items": [], "next_cursor": null}`
  (the page used to skip that read for such a lesson).
- **Thread**: always present; the lesson thread has no A2UI surface, so it is the key without
  the per-turn surface payload.
- `/agent/status` stays its own read (it is the tutor's availability and carries the client's
  pending-retry logic); it was never part of the lesson data.

## Request counts to first content

Counting method: every `/api/v1/*` request the browser issues between navigation and the
lesson's first content paint (same method as slice 1 in
`docs/evidence/item472-slice1/MEASUREMENT.md`). The shell's own opening read (`GET /ui/bootstrap`,
slice 1) is counted as one of the requests, because it is a request the page waits on.

| Path | shell | lesson aggregate | /agent/status | standalone lesson reads | total |
|---|---:|---:|---:|---:|---:|
| BEFORE (main d3bd6c37, first cold load) | 1 | 0 | 1 | 6 + n *(enrollment, release, reader, attempts when quizzes, n note reads ≥ 1, thread, settings)* | **8 + n (≥ 9, audit: 10+n)** |
| AFTER, modern (aggregate 200) | 1 | 1 | 1 | 0 | **3** |
| AFTER, aggregate 404/older server | 1 | 1 (probe, 404) | 1 | 6 + n | 9 + n |
| AFTER, aggregate 500 / non-contract body | 1 | 1 (probe fails) | 1 | 6 + n | 9 + n |

On the modern path the lesson page issues no other data read before or after content: notes
for every block are settled by the aggregate (a block with an empty editor and no note read),
attempts and the thread and settings all come from the same answer. Two counts to report
separately, never folded into the 3:

- **Writes after content** (`PUT /progress`, `POST /attempts`, `PUT /notes/{block}`,
  `PUT /lesson-settings`) are learner actions, unchanged, not part of the arrival count.
- **Fallback probe** on the rows above: one 404/non-contract probe for the page load; the
  client remembers "no such route" so the settings hook, the session and the thread do not
  each pay a probe.

The hover prefetch is not part of the arrival count: hovering the next lesson's row issues
**1** extra request for **that** lesson (debounced 120 ms, once per row; keyboard focus warms
immediately on a hover-capable device; nothing on a device without hover, for hover or focus,
and nothing for the open lesson). Opening the lesson it warmed
then costs no second read (page-load reuse, covered by the specs).

## Files

- Backend: `monolith/application/mytutoros/platform/learning/lesson_bootstrap.py` (new),
  `.../learning/router.py` (route), `tests/platform/learning/test_lesson_bootstrap.py` (new).
- Client: `features/learner-home/lessonBootstrap.ts` (new),
  `features/player/useLessonPrefetch.ts` (new), `features/player/useLessonSession.tsx`,
  `features/player/LessonOutlinePanel.tsx`, `features/player/LessonMap.tsx`,
  `features/tutor/useLessonThread.ts`, `features/tutor/useLessonSettings.ts`,
  `features/tutor/LessonExperience.tsx` (passes the lesson ids to `useLessonSettings` only),
  `features/tutor/LessonThread.tsx`, `shared/ui/OutlineRow.tsx`, `shared/ui/LessonOutline.tsx`,
  `scripts/feature-boundaries-baseline.json` (one new `player -> learner-home` edge).
- Specs: `tests/learner-home/lesson-bootstrap.spec.ts` (client contract, reuse, fallback),
  `tests/learner-player/lesson-bootstrap.spec.tsx` (3-request page, fallback page, thread and
  settings from the aggregate, hover/focus/touch/dedupe prefetch), `tests/tutor/fixtures.ts`
  (fixture can serve the aggregate; default is a server without it), `tests/tutor/thread-view.spec.tsx`
  (its exact lesson-open request list gains the one aggregate probe of the fallback path).

## What the heavy slot must measure

1. `npm ci`, `npm run typecheck`, full + targeted vitest, `npm run lint`, backend
   `ruff check`/`ruff format --check` and pytest with a database (CI runs the DB-backed
   platform tests; locally they skip without `PLATFORM_TEST_DATABASE_URL`).
2. One production build and `node ./scripts/route_budgets.mjs`: lesson route ≤ 321 KB with the
   constants unchanged; watch the lesson route's own chunk growth from the new client and
   confirm the client spec's lazy imports keep it small.
3. Seeded headless run (1440×900 and 390×844), production artifact on loopback, measuring the
   lesson page's data requests to first content: expect **3** on the modern path and the
   fallback rows above when the aggregate route is made to 404. Hover-prefetch assertion: exactly one request for the
   hovered lesson, none on repeat hover, none on the touch viewport; keyboard proof: focusing
   the next lesson row issues the same one prefetch, and opening it costs no second read.
4. Screenshots + `browser-evidence.json` + `README.md` (self-judge, deviations) in this folder.

## Deviations and risks for the heavy slot

- Prefetch covers the outline rows of `LessonOutlinePanel` and `LessonMap` and the thread's
  closing next-lesson link; the course overview page (`/learn/courses/[enrollmentId]`) and
  the Read face's previous/next links in `LessonChrome` are not wired (left out to keep this
  PR clear of PR-C's lesson chrome; opening a lesson from those still costs the 3 reads).
- Hover prefetch requires `(hover: hover)` and `(pointer: fine)`. On a touch viewport (390)
  neither hover nor focus prefetches, by design and as measured (a tap focuses a link too, so
  a focus prefetch there would double every tap's read); keyboard focus prefetches at once on
  a hover-capable viewport.
- The lesson-page specs run with the bootstrap client's page-load reuse forced on (its test
  default is off, like the Today aggregate's); legacy specs run with it off and see the one
  aggregate probe followed by the fallback reads.
- `useLessonSession.tsx` grew to 634 lines (limit 700, no baseline entry needed).
- No `TutorTranscript.tsx` change survived the final wiring (it was reverted to main).
