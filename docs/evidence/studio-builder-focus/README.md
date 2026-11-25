# Studio builder focus layout — evidence

Screenshots the owner approves before #117 merges. Every shot is the builder for
the course **Focus layout review course → Getting started → Why layout matters**,
signed in as the same author account.

## Method

- **before-**: the owner's running local product at `http://127.0.0.1:53000`
  (main checkout, same API on `:58000`). Nothing on it was started, restarted or
  rebuilt for these shots.
- **after-**: this branch (`nguyenhoanhson797/gar`) on a dev server at
  `http://127.0.0.1:3300` with `MYTUTOROS_NEXT_DIST_DIR=.next-evidence`, against
  the same API and the same course, at branch head `8e2c884` (the follow-up that
  hides the block action bar while a text editor is focused).
- Captured through the signed-in browser at the viewport in the file name
  (1920×900, 1440×900, 1280×900, 1024×900, 390×900; focus mode at 1440×900),
  device pixel ratio 1 and page zoom 100%. The Next.js dev overlay (`nextjs-portal`) is
  hidden; nothing else on the page is hidden, cropped or edited.
- `after-builder-focus-1440.png` is focus mode after <kbd>Ctrl</kbd>+<kbd>.</kbd>.
- `after-builder-text-toolbar-1440.png` and
  `after-builder-text-toolbar-390.png` are the new floating text bar: the rich
  text block is focused and a word is selected ("here" at 1440, "media" at 390);
  the bar appears over the selection and is absent until then (see the other
  shots). Its phone controls are 40×40 CSS px; the bar stays 22–282 px inside
  the 390 px viewport. While a text editor holds focus the block's own action
  bar (Add block, Style, delete) steps aside, so only one bar is on screen;
  it returns as soon as the editor lets go, which is why the other shots show
  it in its usual place.
- `after-course-1440.png` and `after-settings-1440.png` are the audited Course
  and Settings surfaces: they share the same one-row studio bar and their own
  page title row is gone, so the first card starts the page.

The course was recreated for this run because the previous fixture course no
longer existed for the account; it is the same title, module, lesson and blocks
as the earlier shots (three blocks: heading, paragraph, code sample).
