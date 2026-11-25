# Preview tab layout — evidence

Course: **Next.js for Create React App Developers** (`a0331c45-a905-4e1b-bb86-91f3cb4eeb40`).
Captured 2026-11-25 for the "slim studio bar, lessons as a left outline" change.

## How each shot was captured

Every image is the real Studio page, in the signed-in local browser (the
owner's account, auth disabled on both servers), device pixel ratio 1, page
zoom 100%, only the Next.js dev overlay (`nextjs-portal`) hidden. Nothing else
is hidden, cropped or edited.

- `preview-before-*.png` — the owner's running local product at
  `http://127.0.0.1:53000` (`main`, `fe0762f`), the checkout that was already
  running; it was not started, restarted or rebuilt for these shots.
- `preview-after-*.png` — this branch (`nguyenhoanhson797/preview-outline`,
  rebased on the #117 head `c5aa564`) on a dev server at
  `http://127.0.0.1:3301` with `MYTUTOROS_NEXT_DIST_DIR=.next-evidence`,
  against the same API (`http://127.0.0.1:58000`) and the same course.
- Widths: 1440x1200, 1024x1200 and 390x900. `preview-after-390-outline.png` is
  the same phone render with the "Course outline" sheet open.

## What changed

- **Before:** a global top bar, a studio row with undo/redo/Save, and a third
  row of Course/Builder/Settings/Preview tabs. The Preview surface then opened
  with its own "Draft preview" pill, the full course title and the whole
  description in a card, followed by a Lesson dropdown.
- **After:** one 48px studio bar (course link, lesson, section switch, Publish,
  overflow). The Preview surface adds no header row of its own: lessons are the
  left outline (marking the current lesson `aria-current`), the lesson content
  is the only card, and the description is clamped to one line on a phone and
  two lines from `sm` with the existing **Show details** / **Hide details**
  disclosure under the outline.
- Below `lg` the outline collapses into the **Course outline** button and a
  bottom sheet; every outline row and that button is at least 40px tall on a
  phone, and the studio bar shows the lesson being read instead of three
  truncated crumbs.
- Focus mode (<kbd>Ctrl</kbd>+<kbd>.</kbd>) is still scoped to the builder tab
  (`BuilderLayout` ignores the shortcut unless the builder is on screen), so
  there is no preview focus-mode pair to show: pressing it on this tab leaves
  the 1440 render unchanged.
