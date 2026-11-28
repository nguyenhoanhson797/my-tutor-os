# Studio one bar — evidence

Screenshots for item 55: every studio course surface draws exactly one bar.
Every shot is the course **One bar review course → Getting started → Why one bar
matters**, in the same signed-in local browser.

## Method

- **Head:** branch `nguyenhoanhson797/studio-one-bar` at `acb5756`
  (`acb5756ba4cbe9a157621cf48c205297f87dcd78`), rebased onto `origin/main`
  `ac67817` (which includes #117, the 48px studio bar, and #119, the Preview
  outline). The evidence commit with these images follows the head they were
  taken on.
- **Server:** this branch on a dev server at `http://127.0.0.1:3300` with
  `MYTUTOROS_NEXT_DIST_DIR=.next-evidence`, against the API at
  `http://127.0.0.1:58000`. The owner's running product on `:53000` was not
  restarted or rebuilt; the fixture course was created through the same API so
  the shots show real authoring data.
- **Capture:** signed-in browser, 1440×900, 1024×900 and 390×900 (the width is
  in the file name), device pixel ratio 1 and page zoom 100%. The Next.js dev
  overlay (`nextjs-portal`) is hidden; in the open-overflow shot the dropdown's
  entry animation is also disabled so the menu is painted. Nothing else is
  hidden, cropped or edited.
- **Rebase note:** the Course and Settings shots were captured on the pre-rebase
  head `dc237fc`; between that head and the rebased code head the only changes
  are #119's Preview files and Studio `breadcrumbSlot`, plus two desktop
  commits, so those surfaces are untouched and the shots stay as captured. The
  Preview and overflow shots were recaptured on `acb5756`.
- **Second rebase (2026-11-28):** the branch now sits on `origin/main`
  `fc1d2ab` (after #117, #119, #121's lesson player and #153–#169). Only
  `features/platform/shell/routes.ts` and
  `features/product-shell/ProductAppShell.tsx` conflicted: main had added
  `isLessonPlayerRoute` and used it for the learner lesson player, while this
  branch had replaced `isBuilderRoute` with `isStudioCourseRoute` for
  `chromeless` so every studio course surface draws the one bar. Resolved by
  keeping main's lesson-player rule (`ownHeader`/`chromeless`/`fullBleed`
  extended by `lessonPlayer`) and this branch's rule (all `/create/courses/<id>`
  routes use the studio bar, `isBuilderRoute` deleted), so both hold. No studio
  surface changed, so the screenshots are still the captured ones; typecheck and
  `tests/product-shell` (154 tests) were re-run on the rebased head.

## What changed

- **Before:** Course, Settings and Preview drew the product global header
  (search, Account, notifications) above the studio bar; only the builder hid
  it. The page had two bars.
- **After:** `ProductAppShell` marks every `/create/courses/<id>/…` route
  chromeless, so the product global header is gone on Course, Builder, Settings
  and Preview, and the 48px studio bar is the only bar. Search, Account, app
  Settings and Notifications move into the studio bar's overflow menu (the same
  entries the builder already had) and are reachable on all four tabs.
- `after-course-{1440,1024,390}.png` and
  `after-settings-{1440,1024,390}.png` show those surfaces. On 1024 and up the
  section switch (Course / Builder / Settings / Preview) is in the bar; below
  `lg` it is in the overflow.
- `after-preview-{1440,1024,390}.png` show main's Preview, now with #119's
  course outline (a left column from `lg`, a **Course outline** button and sheet
  below it), the compact one-line/two-line description with **Show details**,
  and the same one studio bar. No second header row of its own.
- `after-overflow-390.png` is the 390 render with the overflow menu open, on
  Preview: Course details, Builder, Course settings, Preview lesson, Undo, Redo,
  Save draft, Search the marketplace, Account, Settings, Notifications, Create
  course.

## Preview scope

#119 is merged into main, so this Preview includes its outline; the shots above
were regenerated on the rebased head. This branch touches no Preview, outline or
player file; its only overlap with #119 was the one `StudioCourseShell` shell
line (`globalHeaderHidden`), and #121's player files are untouched.
