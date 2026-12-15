# Shared outline rows — evidence (item 73)

Screenshots and keyboard steps for the one outline row anatomy (`shared/ui/OutlineRow`
+ `OutlineList`) across the three surfaces that render it: the builder outline (edit
variant, `features/studio/outline/OutlineRows.tsx`), the Preview column and the learner
outline/lesson map (read variants, via `LessonOutline` — PR #161 moved the Preview
column onto it).

Captured **2026-12-15** from `origin/main` head
`051ca79a522c0241b805b5d6a1d5d71037c4432f` in the fresh worktree
`D:/temp/item73-proof-1215` (branch `proof/item73-outline-evidence`). The screenshots
are unedited viewport captures of a production build; no product code was changed.

## Method — what this is, and what it is not

- **Real production build, seed-mocked reads.** The web app was built once
  (`npm run build`, Next.js 16.4.6 webpack standalone) and served from
  `.next/standalone/server.js` on `http://127.0.0.1:32471`. Every `/api/**` request
  the browser made was answered in Playwright from a seed JSON fixture built from
  the app's own types (`shared/contracts/platform.ts`, `shared/contracts/ui-context.ts`,
  `features/learner-home/types.ts`, `features/studio/api.ts`,
  `features/studio/draft/applyOpsSchema.ts`). No live API, database, Docker stack or
  owner/account data was used. Auth is off by default in this build; the product's
  session gate still received the seeded `/api/v1/auth/session` and
  `/api/v1/ui/context` views. The only write shape exercised was the builder
  `POST /api/v1/courses/{id}/ops`, which mutated the in-browser seed state only.
- **Why seed-mocked:** the full local stack (Docker Postgres/Redis/Mailpit/MinIO +
  API sign-in) was not available for this capture, so these are seed-mocked reads
  against the real production build, not the real API. The 17 distinct API requests
  seen are listed below; there were 0 unhandled API paths, 0 console errors, 0 page
  errors and 0 non-2xx responses across the 17 browser contexts of the final run.
- **After-only on main.** These images are **after** shots of current `main`
  (`051ca79a`). No `before` build at `08a99a29` was made in this pass (one build
  budget; the old head predates current routes/schema), so this directory makes no
  new before/after visual claim and no before evidence is invented. The merged
  before/after evidence this work builds on is in
  [`docs/evidence/preview-outline.md`](../preview-outline.md) and
  [`docs/evidence/lesson-guided-fix/README.md`](../lesson-guided-fix/README.md).
- **Browser:** Playwright 1.57.0 driving bundled Chromium `143.0.7499.4` with
  `chromium.launch({ headless: true })`; contexts use `reducedMotion: "reduce"`,
  `locale: "en-US"`, `colorScheme: "light"`, device pixel ratio **1** and viewport
  **1440×900** or **390×900** (page zoom 100%). The production build has no Next.js
  dev overlay in the DOM (`nextjs-portal` absent on every shot); nothing was hidden,
  cropped or edited after capture.
- **Driver location:** `D:/temp/opencode/item73-capture/{seed.mjs,capture-outline-evidence.mjs}`
  (outside the repo, so this PR is docs-only). The capture driver was run four
  times while fixing 390 readiness waits (the 390 builder outline only exists once
  its drawer opens; the 390 preview outline is a bottom sheet; the 390 Read keyboard
  test had to record the menu failure explicitly). The final run
  (`2026-12-15T22:00:08+07:00` – `22:01:49+07:00`) exited 0 with `failures=0`,
  `unhandled=0`; all PNGs in this directory are from that final run.

### Seed fixture (all IDs, account and course content are fixtures)

**Outline rows review course** — 2 modules / 5 lessons:

| Module | Lessons | Learner-visible blocks |
|---|---|---|
| Getting started | Why layout matters · Reading the outline · Your first change | heading, rich_text; callout, code, rich_text, heading, rich_text; heading, reflection |
| Going further | Practice makes progress · Assessments in the map | heading, rich_text, reflection; quiz.single_choice, quiz.true_false |

The seed's display order in this build is **Getting started** (Why layout matters →
Reading the outline → Your first change) then **Going further** (Practice makes
progress → Assessments in the map). The assessment lesson is quiz-only and therefore
renders the assessment marker + "Assessment" detail. Seeded learner state: current
lesson **Reading the outline**; completed lesson **Why layout matters**; in the current
lesson **Checkpoint** (callout) is the block in view (`aria-current="step"`), **const
rows = outline.map(toRow);** (code) is completed, the two rich_text blocks are not
started. Seeded `/api/v1/lesson-settings` returns `{ view: "tutor", lead: "only_when_asked" }`;
URLs pass `?mode=lesson` or `?mode=tutor` explicitly for the captured faces.

## Shots

All files are in this directory; viewport is in the file name.

| File | Surface / state |
|---|---|
| `builder-outline-1440.png` | Builder outline, **Structure** tab: 2 modules, 5 lessons, **Reading the outline** selected (`bg-accent`), assessment marker on **Assessments in the map**, drag handles, collapse toggles, add/delete controls and Add module visible. |
| `builder-outline-390.png` | Builder at 390: left drawer open via **More actions → Show block library**, Structure tab, **Reading the outline** selected; full lesson titles visible; nested list inset border. |
| `preview-outline-1440.png` | Preview column at 1440: `LessonOutline` picker in the left card, **Reading the outline** selected (`aria-current="true"`), **Your first change** not selected, assessment marker, course description under the outline, lesson block content on the right. |
| `preview-outline-390.png` | Preview at 390: **Course outline** bottom sheet open with the shared `LessonOutline` (default **Why layout matters** selected); 40px rows; `Close` button in the sheet header. |
| `learner-outline-1440.png` | Learner Read face (`?mode=lesson`) at 1440: `LessonOutlinePanel` left column; **Why layout matters** Completed, **Reading the outline** Current lesson + `aria-current="page"` + selected, other lessons Upcoming; assessment marker on the last lesson; Course map link. |
| `learner-outline-390.png` | Learner Read face at 390: lesson outline drawer open (opened with a pointer click — see keyboard defect below); 40px rows, state chips, assessment marker, Course map link. |
| `learner-map-1440.png` | Learner Guided face (`?mode=tutor`) at 1440: `LessonMap` left column with current lesson expanded via `detailForLesson`: groups **Lesson start** (3 rows) and **Read the markers** (1 row) both open; done check on the code row, current dot + bold + `aria-current="step"` on Checkpoint, todo circles on remaining rows; Course map link. |
| `learner-map-390.png` | Learner Guided face at 390: **Lesson context — 1/5** bottom sheet open on the **Outline** tab (Outline/Notes segmented control), same `LessonMap` with both groups open and done/current/todo markers; 40px rows. |

## Keyboard steps (observed in the real running UI)

Legend: **PASS** = observed in this run; **FAIL** = observed failure; **N/A (not
implemented)** = the component does not implement it (recorded so it is not assumed).

### Builder outline (edit variant)

- **PASS — Tab order/focus ring (1440):** from Structure, Tab reaches Hide block
  library → module drag handle → collapse toggle → module title → Add lesson → Delete
  module → lesson drag handle → lesson title → Delete lesson …, etc. (30 of 67 stops
  were inside the outline). Every stop reported `:focus-visible=true` with a visible
  2px outline or Antd double box-shadow ring. Sizes: module handle/collapse 24×24,
  module title 20px high, Add lesson/Delete 40×36, lesson handle 20×20, lesson title
  20px high, Add module 40px high.
- **PASS — selection by keyboard:** Enter on **Your first change** / Space on
  **Practice makes progress** selects it (canvas heading updates, selected row gets
  `bg-accent`).
- **FAIL — selected row has no programmatic state:** neither the row nor title button
  carries `aria-current`/`aria-selected` (`OutlineRows.tsx:331` passes `current={selected}`
  to `OutlineRow`, but no `ariaCurrent`; `OutlineRow.tsx:103-110` only emits
  `aria-current` when a caller passes it). Selection is visual only for AT.
- **PASS — inline rename:** F2 on a lesson opens the **Lesson title** input (autoFocus);
  Enter commits (`Reading the shared outline`); F2 + Escape cancels with the title
  unchanged. F2 on a module opens **Module title**; Enter commits (`Foundations`).
  Enter/Space on a module title does nothing (modules are not selectable).
- **PASS — collapse/add/delete:** Enter on **Collapse Getting started** collapses it
  (`aria-expanded="false"`, label becomes Expand Getting started, 5→2 visible lesson
  rows); Space re-expands (5 rows). Enter on **Add lesson to Foundations** adds one
  **New lesson**; Enter on **Add module** adds **Module 3**. Enter on Delete lesson
  opens the Popconfirm (Cancel/Delete visible); Enter on **Delete** removes the new
  lesson (6→5 rows, popover gone).
- **PASS — keyboard reorder (dnd-kit handle):** Space on **Move lesson Reading the
  shared outline** sets `aria-pressed="true"` and announces "Picked up … Use the
  arrow keys to move it, Space to drop."; ArrowDown moves it down (order swaps after
  Your first change; announces "Moved … down"); Space drops (`aria-pressed="false"`,
  "Dropped …"). Space + Escape on another handle cancels with no order change and
  announces "Cancelled moving …". Module handle Enter + ArrowUp moves **Going
  further** above **Foundations**; Enter drops.
- **N/A — arrow-key row navigation:** ArrowDown on a focused lesson title stays on
  that title (no roving row navigation in `OutlineRow`/`OutlineList`).
- **FAIL/gap — 390 drawer is not a modal focus context:** at 390 the outline lives in
  `#builder-outline` opened from **More actions → Show block library**. Enter on More
  actions opens the menu with focus still on the trigger; ArrowDown on the trigger
  does not move; Tab enters the menu; focusing **Show block library** and pressing
  Enter works (builder menu items are dispatched by `StudioShell`'s menu-level
  `onClick`, `StudioShell.tsx:290`). After the drawer opens, focus falls to `<body>`;
  the aside has no `role`, `aria-modal` or `tabIndex` (`BlockCanvas.tsx:245`). A
  40-step Tab walk from Structure visits the drawer controls (Hide block library,
  handles, collapse, titles, add/delete, Add module) and then continues into the
  canvas blocks instead of wrapping. Escape closes the drawer, but if focus had
  already moved into the canvas it lands there (observed active: "Block style"), not
  on the opener. Target sizes in this drawer: row containers 48px high, but inner
  drag handles 20×20/24×24, collapse 24×24, title buttons 20px high, add/delete 40×36.

### Preview column (`LessonOutline` read/picker variant)

- **PASS — Tab/focus ring (1440):** 18 stops, 5 inside the outline; every lesson row
  button shows the shared `focus-visible:ring-2` box-shadow ring, row height 32px
  (`lg:min-h-0`).
- **PASS — Enter/Space select:** Enter on **Reading the outline** selects it and
  updates the article heading (`h3` = Reading the outline) with
  `aria-current="true"` on that button alone; Space on **Your first change** does the
  same for that lesson (`aria-current="true"`). ArrowDown on a focused row button
  stays put — **N/A** row arrow navigation.
- **PASS — 390 bottom sheet:** opener **Course outline** (40px button) is reachable
  by Tab; Enter opens the dialog. Initial focus is the Close button (36×36). Tab
  cycles the 5 row buttons (each 331×40) → Close → first row (focus trap wraps);
  Escape closes the sheet and returns focus to the **Course outline** opener with its
  focus ring. Reopening with Space works; Enter on **Reading the outline** selects it
  and closes the sheet (`h3` updates, focus returns to opener); Space on **Your first
  change** selects it and closes (`h3` updates, `aria-current="true"`).

### Learner Read face (`LessonOutlinePanel`)

- **PASS — Tab/focus semantics (1440):** 32 Tab stops, 7 inside the outline
  (Hide lesson outline, 5 lesson links, Course map). Every lesson link has
  `:focus-visible=true` and the shared ring box-shadow. Links carry `href`; only the
  current lesson has `aria-current="page"`; state chips are sibling text
  (Completed / Current lesson / Upcoming) with distinct icons, not part of the link
  name. Rows are 32px at 1440; assessment marker on the quiz-only lesson.
- **PASS — Enter on a link navigates:** Enter on **Your first change** changed the
  URL to the lesson-3 route. Note: the outline href has no `?mode=` query, so with the
  seeded saved view (`tutor`) the destination opened the Guided face (observed URL and
  Guided lesson map with lesson 3 Current); navigating with `?mode=lesson` renders
  the Read face. Space on a focused link does not activate (native link behavior;
  URL and scroll unchanged); ArrowDown on a focused link does not move focus —
  **N/A** row arrow navigation.
- **FAIL — keyboard cannot open the 390 Read outline drawer:** at 390 the Read
  outline lives in the drawer opened from **More actions**. Enter on More actions
  opens the menu with focus on the trigger; Tab enters at **Previous lesson**;
  ArrowDown moves to the **Next lesson** link, then to **Show lesson outline**
  (`role="menuitem"`). **Enter on Show lesson outline closes the menu, returns focus
  to More actions, and does not open the drawer; Space leaves the menu open and does
  not open the drawer.** Pointer click opens it. Cause: `LessonChrome.tsx:75-126`
  puts `onClick` on each `compactItems` entry (outline line 104, tutor 111, focus
  122) and passes only `menu={{ items: compactItems }}` at line 276, unlike the
  builder/studio menu-level `onClick` (`StudioShell.tsx:290`). This also affects the
  sibling per-item actions in that same menu. **Not fixed in this PR** (docs-only,
  product defect reported with file:line on item 466).
- **PASS — drawer focus trap once opened (opened by pointer):** `#lesson-outline`
  is `role="dialog"`, `aria-modal="true"`, `aria-label="Lesson outline"`,
  `tabIndex=-1`; initial focus is **Hide lesson outline**. Tab cycles the 5 lesson
  links (all 40px) → Course map (104×20) → Hide lesson outline (48×40) → first link
  (wrap). Escape closes the drawer and returns focus to **More actions**. (A pointer
  was needed only to get past the menu defect above; the Read drawer's Course map
  footer link has no `min-h-control`, unlike the Guided map's 40px one.)

### Learner Guided map (`LessonMap`, 1440 column and 390 Lesson context sheet)

- **PASS — semantics/structure (1440):** lesson links keep `aria-current="page"` on
  the current lesson and state chips; the current block row is
  `aria-current="step"`, bold, with the `.bg-brand` dot and `sr-only` "In progress";
  the completed row has the check (`text-success`, `sr-only` "Completed"); todo rows
  have the circle (`sr-only` "Not started"). Group buttons carry
  `aria-expanded`/`aria-controls`: **Lesson start** starts true (holds the block in
  view), **Read the markers** starts false.
- **PASS — group Enter/Space toggling:** Enter on **Read the markers** expands it
  (`aria-expanded="true"`, block rows 3→4); Space collapses it (3 rows);
  Space on **Lesson start** collapses it (0 rows shown); Enter re-expands it (3
  rows). ArrowDown on a focused group button does not move focus — **N/A** roving.
- **PASS — Tab/focus ring (1440):** 24 stops, 9 inside the map; every link/button
  has `:focus-visible=true` with either the shared box-shadow ring (links, group
  buttons) or outline ring (Course map). Desktop sizes: map lesson links 32px,
  group buttons 26.8px, block rows 22.8px (non-focusable `li` indicators). Block
  rows are display rows, not interactive controls — **N/A** block-row keyboard
  activation.
- **PASS — 390 Lesson context sheet:** **Lesson context — 1/5** trigger is a real
  button; Enter opens the dialog named "Lesson context" and moves focus to Close
  (36×36). Tab walks the **Outline/Notes** segmented radiogroup (348×40), hidden radio
  inputs (0×0), all lesson links (40px high), both group buttons (40px), Course map
  (104×40) and Close, then wraps to the radiogroup (focus trap). Enter on **Read the
  markers** expands it (rows 4). Escape closes the sheet and returns focus to the
  trigger ("Lesson context · 1/5"). **PASS.**

## Self-judge against the merged components

All three surfaces render the merged `shared/ui/OutlineRow` + `OutlineList`
(`LessonOutline` for preview/learner; `OutlineRows` wrapping `OutlineRow` for the
builder). Measured against the merged component contract in this tree:

| Check | Observed in captures |
|---|---|
| Row anatomy / selected state | Row container class is `flex w-full items-center gap-1.5 rounded-control px-1 text-left` at module/lesson densities; selected rows use `bg-accent` (`color(srgb 1 0.898039 0.988235)`) with brand-soft text (`color(srgb 0.639216 0.098039 0.356863)`), matching `OutlineRow`'s current branch. |
| Leading slot / marker / title / detail / actions | Builder: drag handle + collapse toggle, folder marker / lesson number or assessment icon, title button/input, module detail ("3 lessons", "2 lessons · 1 assessment") or lesson "Assessment", Add lesson + Delete. Read: folder marker, assessment icon (`role="img" aria-label="Assessment"`, 1 per course) or number, title, state chip sibling, Course map link. |
| Second line (`detailForLesson`) | Guided map nests the current lesson's two heading groups (Lesson start 3 rows, Read the markers 1 row) and 4 block rows with `OutlineProgressMarker` done/current/todo glyphs; no detail under other lessons. |
| Inset list border | Nested lists are `border-left: 1px solid` + `padding-left: 8px`; builder `inset="wide"` gives `margin-left: 24px`, read variants `inset="tight"` give `margin-left: 8px`. |
| Focus ring | Interactive read rows use the shared `focus-visible:ring-2 focus-visible:ring-ring` (measured box-shadow ring 2px in preview and learner surfaces). Builder handles/titles/collapse use their own 2px outline ring and Antd buttons use the double box-shadow ring. |
| `aria-current` semantics | Preview picker buttons: `"true"` on the selected lesson only. Learner links: `"page"` on the current lesson only. Guided block row: `"step"` on the in-view block only. **Builder rows: none** (visual only) — gap noted below. |
| 40px phone targets (`min-h-10`) | Preview 390 and learner 390 outline links/buttons, map groups and map block rows measure 40px high. Desktop (≥1024) contracts to 32px links / 22.8px block rows / 26.8px groups by design (`lg:min-h-0`). Builder 390 inner handles/collapse/titles are 20–24px (see gaps). |
| State chips | Learner rows show Completed / Current lesson / Upcoming as sibling `span.rounded-full` pills with their own icon and text; chips are outside the link, so the link name stays just the title. |
| Component boundaries | `OutlineRows.tsx` still owns dnd, F2 rename, add/remove, Popconfirm, collapse and draft-blocked state; `LessonOutline` owns links vs picker buttons and `ariaCurrent`; `LessonMap` keeps its bare `li` block rows (not `OutlineRow`) with shared markers. This matches PR #168's split. |

### Gaps / defects observed (no product code touched)

1. **Keyboard defect — phone Read outline cannot be opened from the keyboard**
   (`monolith/application/web/features/player/LessonChrome.tsx:100-104`, menu at
   line 276): the `Show lesson outline` menu item (and its per-item siblings `Show
   tutor` line 111, `Focus mode` line 122) uses per-item `onClick`; Enter closes the
   menu without running it. Pointer click works. See keyboard steps above.
2. **Builder selected row is visual only** (`OutlineRows.tsx:331` passes
   `current={selected}` but no `ariaCurrent`; `OutlineRow.tsx:103-110` only emits
   `aria-current` when passed).
3. **Builder 390 drawer has no modal focus contract** (`BlockCanvas.tsx:245`):
   opening from More actions leaves focus on `<body>`; no focus trap; Tab leaves the
   drawer into the canvas; Escape does not guarantee return to opener. Compare the
   learner drawer in `LessonPanel`/`useDrawerFocus`, which passes the same checks.
4. **Builder 390 touch targets below 40px:** because builder rows are plain
   `OutlineRow` containers (`interactive` is false, so the `min-h-10` at
   `OutlineRow.tsx:81` does not apply), inner title buttons measure 20px high and
   drag handles 20×20/24×24 at 390 (rows are 48px high overall; add/delete 40×36).
   The learner Read drawer's footer **Course map** link is also only 20px high at
   390 (`LessonOutlinePanel.tsx`), while the Guided map's Course map link is 40px.
   If the 40px phone-target rule is meant to cover every outline control, these are
   gaps.
5. **Builder 1440 title truncation:** in the 256px column titles truncate to
   "Getting…", "Why layout m…", "Reading the o…" etc. because handle/collapse/marker
   and two 40px action buttons take the width; at 390 the same titles are fully
   visible. Layout observation, not changed here.
6. **Learner Read 1440 outline panel title truncation:** state chips sit beside the
   link in the 256px panel, truncating longer titles ("Why layout …", "Reading t…").
   All chips remain legible and titles are complete at 390.
7. **Outline links do not carry `?mode=`:** Enter on a learner Read outline link
   changed URL to the next lesson and landed on the saved view (Guided in this seed)
   rather than keeping `?mode=lesson`. Observed behavior, noted for review.

## What changed between `08a99a29` and this head (`051ca79a`)

From the merged PR bodies (`gh pr view 161/168`) and the tree, only #161 and #168
touch this area between the old evidence base and current main:

- **#161 — `web: preview outline uses the shared LessonOutline`:** deleted
  `features/studio/outline/PreviewOutline.tsx` (a ~100-line copy) and renders the
  shared `LessonOutline` in both Preview sites (desktop column and phone sheet).
  Picker rows are buttons with `aria-current="true"`; link rows keep `"page"`. The
  shared row also contributes the `focus-visible:ring-2` ring the copy lacked.
- **#168 — shared `OutlineRow`/`OutlineList`:** extracted `shared/ui/OutlineRow`
  (leading slot, marker, title, second line, trailing controls, selected state,
  focus ring, module/lesson/block density, status chip, progress markers) and
  `shared/ui/OutlineList` (module/lesson skeleton, inset border, optional heading,
  per-module open state, `detailForLesson`). `LessonOutline` is rebuilt on them;
  `LessonMap`'s compact block rows keep their layout but use the shared
  `OutlineProgressMarker`; studio edit rows moved from `OutlineItem.tsx` to
  `OutlineRows.tsx`, still owning dnd, F2 rename, add/remove, delete confirm and
  collapse.

**Before/after statement:** this directory contains after-only shots of
`051ca79a`; there is no new before capture and no pixel/visual-suppression claim
against `08a99a29`. The earlier before/after proof lives in
`docs/evidence/preview-outline.md` (Preview column before/after) and
`docs/evidence/lesson-guided-fix/README.md` (Guided map before/after). The after
render here confirms the merged shared components are what all three surfaces
display at 1440 and 390.

## RAM gate, hidden spawn and teardown

Machine rule: proceed only with ≥ 3.0 GB free RAM and no competing build; all child
processes hidden.

- Initial `npm ci` gate sample: `BEFORE_NPM_CI 2026-12-15T20:34:32+07:00 FreeMB=4063`.
  `npm ci --no-audit --no-fund` ran hidden (`Start-Process cmd.exe … -WindowStyle
  Hidden`) and exited 0 after 26m (`added 1205 packages`). A competing build
  (`build051`) was watched but not touched; free RAM repeatedly fell below 3.0 GB
  while it ran (samples 1979–3601 MB), so the build waited. Gate opened at
  `2026-12-15T21:26:25+07:00 FreeMB=3601 Competing=0`.
- **Immediately before the single production build:**
  `BEFORE_BUILD 2026-12-15T21:26:40+07:00 FreeMB=3580 Competing=0`.
  Build wrapper PID 10928 (`Start-Process cmd.exe /d /s /c "npm run build"
  -WindowStyle Hidden -Redirect…`), exit 0 at `21:48:30+07:00`. One build only;
  `.next/standalone/server.js` + packaged `.next/static` and `public` present.
  `.github`/repo working tree had no product edits (generated `next-env.d.ts` was
  restored to committed bytes).
- **Server:** `Start-Process node.exe -ArgumentList '.next/standalone/server.js'
  -WorkingDirectory …/monolith/application/web -WindowStyle Hidden -RedirectStandardOutput/Error
  -PassThru` with `PORT=32471 HOSTNAME=127.0.0.1`; **PID 20164**; `BEFORE_SERVER_BROWSER
  2026-12-15T21:49:22+07:00 FreeMB=3901`; listening; production HTML HTTP 200, no
  dev-overlay markup.
- **Browser stages:** driver samples immediately before launching Chromium and
  before every context (all ≥ 3.0 GB on the final run; if under 3072 MB the driver
  would record a failure and stop):

  | Stage | Free MB |
  |---|---|
  | before-browser-launch | 4067 |
  | shot-builder-1440 | 4041 |
  | shot-builder-390 | 3892 |
  | shot-preview-1440 | 3876 |
  | shot-preview-390 | 3793 |
  | shot-learner-outline-1440 | 3820 |
  | shot-learner-outline-390 | 3832 |
  | shot-learner-map-1440 | 3872 |
  | shot-learner-map-390 | 3841 |
  | keys-builder-1440 | 3790 |
  | keys-builder-390 | 3732 |
  | keys-preview-1440 | 3830 |
  | keys-preview-390 | 3748 |
  | keys-learner-outline-1440 | 3768 |
  | keys-learner-outline-1440-space | 3823 |
  | keys-learner-outline-390 | 3788 |
  | keys-learner-map-1440 | 3809 |
  | keys-learner-map-390 | 3789 |

  `BEFORE_CAPTURE_RETRY3` before the final driver launch: 4165 MB. Probes and
  earlier capture attempts were also sampled above 3.0 GB (3439–4229 MB). Driver
  itself launched hidden with `Start-Process node.exe … -WindowStyle Hidden`,
  Chromium headless (`headless: true`).
- **Teardown:** stopped only the recorded server PID 20164 with
  `Stop-Process -Id 20164 -Force`; `port32471_listeners=0`; no matching
  standalone/Playwright/Chromium processes remain. `AFTER_TEARDOWN
  2026-12-15T22:03:04+07:00 FreeMB=4047`.

## Not verified

- No live API/database/full-stack run (Docker unavailable), no real account,
  workspace, email verification, sign-in or owner data; all reads are seed-mocked
  and the builder ops POST mutated seed state only.
- No before build/capture at `08a99a29`; no before/after pixel diff for this head.
- No screen reader (NVDA/VoiceOver/JAWS) pass; only DOM/ARIA attributes, focus
  order, computed focus styles, and live-region text were observed.
- Only headless Chromium 143 on Windows at 1440×900 and 390×900, default light
  theme, DPR 1; Firefox/Safari/Edge, other themes/modes, 1024/tablet/other zoom
  levels, touch devices, pointer drag-and-drop and actual phone keyboards were not
  tested.
- The three 390 builder pointer-a11y observations (missing aria-current, drawer
  focus, sub-40px inner targets) and the LessonChrome menu defect were recorded, not
  fixed; other keyboard paths (Read/Guided switch, Notes tab, tutor composer,
  publish, course settings) are outside this evidence pass.
- No `check-pr` was run (per task instruction); PR checks are the CI workflow on
  the docs-only PR.
- Distinct mocked API reads exercised (17 requests across 14 route shapes; all
  `GET` except the seed-mutating builder `POST`): `/api/v1/auth/session`,
  `/api/v1/ui/context`, `/api/v1/courses/{id}`,
  `/api/v1/courses/{id}/preview`, `/api/v1/courses/{id}/ops` (POST),
  `/api/v1/assets?mine=true&limit=100`,
  `/api/v1/agent/courses/{id}/build`, `/api/v1/agent/status`,
  `/api/v1/enrollments/{enrollmentId}`,
  `/api/v1/enrollments/{enrollmentId}/lessons/{lessonId}`,
  `/api/v1/enrollments/{enrollmentId}/notes/{blockId}`,
  `/api/v1/agent/lesson-threads/{enrollmentId}/{lessonId}`,
  `/api/v1/lesson-settings`, `/api/v1/releases/{releaseId}`.
