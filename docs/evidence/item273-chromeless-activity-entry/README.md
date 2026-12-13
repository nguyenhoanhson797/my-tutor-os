# Item 273 — chromeless activity entry button (evidence)

Production renders of the chromeless agent-activity entry on the two
chromeless surfaces (course studio and lesson player, whose own bars
replace the product top bar), from the production build of branch
`nguyenhoanhson797/feat-chromeless-activity-entry` at the rebased head.
Seed data only: the standalone production server was driven headlessly
while every `/api/v1` read was answered from seed JSON in the driver
(seed session, seed course/draft, one seeded build task with
`course_build.*` events, one seed chat conversation, seed enrollment /
release / lesson). No owner account, course or conversation data is in
any shot, and no real build, chat or teach run happened.

The driver opened the drawer with the real UI: keyboard focus + Enter
on the studio bar and on the lesson Read bar, pointer click on the
lesson Guided header and on the studio no-task entry. The studio drawer
shots are the task-scoped open (mode `build` pressed, this run's lesson
rows including the `review_rejected` failure); the lesson and no-task
shots are the session-scoped open (seed chat run/model rows).

## Shots

| File | What it proves |
|---|---|
| `studio-1440-entry.png` | Bare activity icon in the studio bar (right cluster, before Publish), no card/bar chrome of its own; the kept PR 384 pill reads "1 lesson failed" under the bar. |
| `studio-1024-entry.png`, `studio-390-entry.png` | Same entry at tablet/phone widths; at 390 the lesson switcher truncates, the entry and Publish stay reachable. |
| `studio-1440-drawer.png` | Drawer opened from the studio entry by keyboard: `build` pre-filtered, task rows for this run (started / lesson done / lesson failed `review_rejected` / started). |
| `studio-1024-drawer.png`, `studio-390-drawer.png` | Same task-scoped drawer at the other widths (bottom sheet at 390). |
| `studio-1440-notask.png` | No-task state: course never built, so the pill is absent and the same entry opens the session-scoped drawer (seed chat) instead of inventing a task filter. |
| `lesson-guided-1440-entry.png` | Bare activity icon in the Guided face transcript header, beside the Read/Guided switch (the lesson default face). |
| `lesson-guided-1024-entry.png`, `lesson-guided-390-entry.png` | Same entry at tablet/phone widths in the transcript header. |
| `lesson-guided-*-drawer.png` | Session-scoped drawer opened from the Guided header entry (pointer click). |
| `lesson-read-1440-entry.png` | Bare activity icon in the Read face lesson bar, beside Focus mode and the overflow menu. |
| `lesson-read-1024-entry.png`, `lesson-read-390-entry.png` | Same entry at tablet/phone widths; at 390 it sits between the Read/Guided switch and the overflow menu. |
| `lesson-read-*-drawer.png` | Session-scoped drawer opened from the Read bar entry (keyboard at 1440). |

## Self-judge against the PR 169 mocks (`docs/evidence/agent-activity/`)

- Drawer at 1440 matches the mock's shape: right-hand panel, mode pills,
  tree left and detail pane right, Live marker — unchanged drawer code,
  opened through the new entries with the pill's routing.
- The entry itself follows the memo's "openable from any view" ask with
  no chrome of its own: one bare icon button inline in each surface's
  existing bar/header (studio bar, lesson Read bar, Guided transcript
  header), using the kit's text-button recipe and tokens, 40 px minimum
  targets. Nothing sits in a card, strip or bar added for this slice.
- At 390 the entry stays visible and tappable on all three surfaces;
  the drawer is the full-screen sheet the mock shows.

Deviations, stated plainly:

- Colours follow the active theme's tokens (default `pop` theme, pink
  brand), not the mock's fixed purple palette — tokens only.
- The studio entry's task routing is resolved at mount from the pill's
  own latest-build lookup; a retry started elsewhere after mount is
  followed live by the kept pill on the builder tab, while the bare
  entry picks it up on the next mount. The drawer request itself is
  identical to the pill's.
- Lesson entries open the session-scoped drawer (no task id exists in
  the lesson context), not a teach-filtered one: the HTTP adapter has
  no teach sessions listing yet, so a teach preset would open an empty
  picker. This matches the PR 384 precedent of not inventing a filter
  the backend cannot answer.
- The drawer shots show the seeded 404 console line for the adapter's
  course-resolution fallback on session opens (seeded in the driver);
  it is driver seed behaviour, not product behaviour.
- Screenshots were taken with API reads intercepted by seed JSON
  against the standalone production artifact (no backend process), so
  streamed live-tail behaviour against a real task is not pictured;
  the empty SSE stream the driver returns exercises the drawer's
  pause/refresh path only.

## Method (repeatable)

Fresh `npm ci`, one `npm run build` (a second build was needed after
the Guided-face entry landed — the first drive showed the default
lesson face has no `LessonChrome` bar), standalone server spawned
hidden (`Start-Process -WindowStyle Hidden`, log redirect, torn down
by exact PID, port confirmed free), headless Chromium (`headless:
true`) driving the built UI. Free-RAM samples immediately before the
build and browser stages were 3.01 GB and 3.83–4.25 GB respectively.
