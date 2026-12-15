# Outline keyboard, focus, targets and mode links - evidence (item 469)

Evidence for the item 73 outline defects (`docs/evidence/outline-rows/README.md`) fixed in
product commits `144bb6ee`, `a767042e` and `eb199a00` on branch
`nguyenhoanhson797/fix-outline-keyboard-focus` off `29bb438c`. Product head when the
captured build was made: **`eb199a00`**.

Captured **2026-12-16** from a production build in
`D:/orca/workspaces/my-tutor-os/otter` with headless Chromium. Eight viewport captures
and 28 keyboard/pointer/geometry checks are in this directory; the final capture run
(`01:43:25` - `01:44:12` +07) exited 0 with `checks=28 failures=0 unhandled=0`.

## Method - what this is, and what it is not

- **One real production build, seed-mocked reads.** The web app was built once for the
  final product head (`npm run build`, Next.js 16.4.6 webpack standalone; route budgets
  passed) and served from `.next/standalone/server.js` on `http://127.0.0.1:32472`.
  Every `/api/**` request the browser made was answered in Playwright from the seed
  fixture (`seed.mjs`, copied from the item 73 evidence driver): 2 modules, 5 lessons,
  fixture course/enrollment/release/user IDs, no live API, database, Docker stack or
  owner/account data. The 16 distinct API reads were all answered; 0 unhandled API paths,
  0 console errors, 0 page errors, 0 non-2xx responses across the 20 browser contexts of
  the final capture run. No write path was exercised.
- **Browser:** Playwright 1.57.0 driving bundled Chromium `143.0.7499.4` with
  `chromium.launch({ headless: true })` explicitly. Contexts use `webfont` ready wait,
  `reducedMotion: "reduce"`, `locale: "en-US"`, `colorScheme: "light"`, device pixel ratio
  1 and viewport **1440x900** or **390x900**. Screenshots are unedited viewport captures
  (no crop, no `nextjs-portal` dev overlay). The app's default `pop` theme was used, whose
  `--control-height` token is 40px.
- **Hidden spawn:** every child process was started with
  `Start-Process -WindowStyle Hidden` (npm ci, tests, typecheck, lint, static checks,
  build, standalone server, capture driver) and the browser explicitly with
  `headless: true`. Only the driver's own server PID (`28716`) and capture PID were
  managed; the server was stopped after capture and port 32472 confirmed free. No
  Chromium processes remained. `D:/temp/qa-desktop`, `D:/temp/opencode/build051` and
  owner postgres 47432 were never touched.
- **Before values:** no separate before build was made (single-build budget); before target
  sizes below are the measured values recorded in `docs/evidence/outline-rows/README.md`
  and `D:/temp/opencode/item73-capture/results.json` from item 73. After values are real
  bounding rects measured in this run.
- **Driver:** `D:/temp/opencode/outline-fixes-capture/{seed.mjs,capture-outline-fixes.mjs,results.json}`
  (outside the repo). Raw results JSON is outside the repo; this README records the
  observations.

### RAM samples (free physical memory before each heavy stage)

| Stage | Time (+07) | Free MB |
|---|---|---:|
| before `npm ci` | 00:45:18 | 5365 |
| before targeted tests/typecheck | 00:59:40 | 4379 |
| before first production build | 01:09:50 | 4558 |
| before first browser capture | 01:24:13 | 5303 |
| before rebuild after Enter fix | 01:36:09 | 4317 |
| before final browser capture | 01:43:24 | 4564 |
| before final targeted tests | 01:45:01 | 4677 |

The final browser run stayed between 4489 MB and 4002 MB free across all contexts; no RAM
gate closed. Builds ran one at a time with no competing build.

## Self-judge against the item 73 defects

| Item 73 defect | Change (file:line at `eb199a00`) | Observed result (final run) |
|---|---|---|
| Read 390 **More actions** menu ignored keyboard activation for Show lesson outline, Show tutor, Focus mode (`LessonChrome.tsx:75-126,276`) | `LessonChrome.tsx:80-105` menu-level `onClick` dispatch, Space keydown action, Enter `preventDefault` + controlled close; `:318-322` `menu={{ items, onClick, onKeyDown }}`. Chromium exposed a real Enter side effect: the action focused the opened drawer's first control (Hide lesson outline) or More actions before the Enter key finished, and the default activation clicked it (closing the drawer / reopening the menu). `onCompactMenuKeyDown` now prevents that default activation. Regression assertion added in `tests/learner-player/lesson-layout.spec.tsx:164-172,597,619,641,655`. | **PASS.** Read 390 menu opened with More actions + keyboard and focused each item by Tab/ArrowDown. Enter and Space both opened the outline drawer, opened the tutor drawer, and toggled Focus mode (`aria-pressed="true"`); menu closed after each. Pointer activation of all three also passed. **No defect remains.** |
| Builder 390 left drawer was not a modal focus context (`BlockCanvas.tsx:245`) | `BlockCanvas.tsx:102-103` `outlineDrawer = Boolean(leftRail) && outlineOpen && !focus && !wide` + `useDrawerFocus`; `:250-268` adds `role="dialog"`, `aria-modal`, `aria-label="Block Library"`, `tabIndex={-1}` and Escape close only in drawer mode. Shared hook moved to `shared/ui/useDrawerFocus.ts`; `StudioShell.tsx:294-297` focuses More actions before an overflow drawer action so the hook captures it as opener. | **PASS.** Drawer opened purely by keyboard (More actions + Show block library). Focus entered the dialog on the Block Library tab; 25-step Tab walk cycled inside the drawer and wrapped back to the first control; Shift+Tab from the first wrapped to Add module; Escape closed the drawer and returned focus to `More actions`. At 1440 the outline column has `role=null`, `aria-modal=null`, `tabIndex=null` and keeps normal page tab order (static column unchanged). |
| Selected builder lesson row had no programmatic state (`OutlineRows.tsx:331`, `shared/ui/OutlineRow.tsx:103-110`) | `OutlineRows.tsx:334` passes `ariaCurrent={selected ? "true" : undefined}`; `shared/ui/OutlineRow.tsx:110,119` emit `aria-current` on button and plain `<div>` branches. | **PASS.** At both 1440 and 390 the selected row is a single `div[aria-current="true"]` (`Reading the outline` selected); only selected rows carry it. Pointer click selected `Your first change`; keyboard Enter on `Practice makes progress` moved `aria-current` to that row alone. Preview/learner pickers keep `aria-current="true"` / `"page"`. |
| 390 targets below 40px (builder handles/collapse/titles/add-delete, Read Course map 20px) | Token sizing `min-h-control min-w-control` with `lg:min-h-0 lg:min-w-0` in `OutlineRows.tsx:127,140,156,173,213,343,372,412`, `OutlineTree.tsx:189`, `BuilderTab.tsx:77-78,88`, `LessonOutlinePanel.tsx:55`; `LessonMap.tsx:86,108,145` already used the token. | **PASS.** See measured rects below. All 29 visible interactive controls in `#builder-outline` at 390 are >=40x40 (min 40x40, `under40=[]`); all 7 interactive controls in `#lesson-outline` at 390 are >=40 high (min width 48, min height 40). Course map is 104.4x40 (was 104.4x20). ≥lg compactness is preserved (1440 rects identical to item 73). |
| Learner outline links dropped `?mode=` when navigating | Implemented (small): `features/player/lessonLinks.ts:4-11`; `LessonExperience.tsx:170,190,192` passes only an explicit mode (`chosen` from URL or in-page switch); `LessonLayout.tsx:145`, `LessonOutlinePanel.tsx:44`, `LessonMap.tsx:69`, `LessonContextRail.tsx:46` pass it to outline link builders. Bare links still let the saved view apply. | **PASS.** Read 1440 outline link href ended `?mode=lesson`; Enter navigated to lesson 3 with URL still `?mode=lesson`, `#lesson-outline` visible and `#guided-lesson-map` absent. Guided 1440 map link href ended `?mode=tutor`; Enter navigated to lesson 3 with URL still `?mode=tutor`, map and transcript visible. **No skip needed.** |

### Measured 390 targets and baseline rows (actual `getBoundingClientRect()`)

| Control (390, builder drawer unless noted) | Before (item 73) | After (this run) |
|---|---:|---:|
| Module drag handle | 24x24 | **40x40** |
| Module collapse toggle | 24x24 | **40x40** |
| Module title button | 20px high | **119.8x40** (title text not truncated) |
| Lesson drag handle | 20x20 | **40x40** |
| Lesson title button | 20px high | **178.8x40** (title text not truncated) |
| Add lesson / Delete module / Delete lesson | 40x36 | **40x40** |
| Add module | 40 high | **333.8x40** |
| Structure / Block Library tabs | 30 high | **50.8x40 / 71.4x40** |
| Hide block library | (antd small) | **40x40** |
| Builder lesson row container | 48 high baseline | **52 high** (>=48; title button 40 + row padding 12) |
| Builder module row containers | 48 high baseline | **64.5 / 81 high** (>=48; summary/detail line included) |
| Learner Read lesson links (`#lesson-outline`) | 40 high | **199.5-223.7 x 40** (unchanged) |
| Learner Read Hide lesson outline | 48x40 | **48x40** |
| Learner Read Course map footer link | 104.4x20 | **104.4x40** |
| Learner Read interactive controls count | — | **7 visible, 0 under 40** (min 48x40) |
| Guided map Course map / group buttons / links | 40 high | unchanged token sizing (`min-h-control`), still 40 |

### 1440 compactness preserved (measured vs item 73)

- Builder outline is still a static column: aside 260px wide, nav 235px wide, no dialog
  attributes.
- Compact controls match item 73: module handle/collapse **24x24**, lesson handle
  **20x20**, module/lesson title buttons **20px high** (53x20 module, 100x20 lesson),
  add/delete **40x36**, Add module **40px high**, tabs **30px high** (71.4 / 50.8 wide).
- Widths were not changed. The baseline 1440 truncation remains (lesson title span
  truncated in the 100px title button / 260px column, as before); at 390 title spans are
  not truncated. No new title truncation was introduced at 390.

## Screenshots (unedited viewport captures, 8 files)

| File | Viewport | Surface / state |
|---|---|---|
| `builder-selected-row-1440.png` | 1440x900 | Builder Structure column, `Reading the outline` selected (`bg-accent`, `aria-current="true"`), compact desktop rhythm, static column. |
| `builder-drawer-focus-390.png` | 390x900 | Builder left drawer at 390 opened purely by keyboard; Structure tab active; focus-visible ring on the module drag handle (40x40). |
| `builder-selected-row-390.png` | 390x900 | Builder drawer at 390 after selecting `Reading the outline`; selected row highlighted with `aria-current="true"`, full titles visible, 40x40 controls. |
| `learner-read-menu-390.png` | 390x900 | Learner Read face at 390: More actions overflow menu opened purely by keyboard, focus on Show lesson outline. |
| `learner-read-drawer-keyboard-390.png` | 390x900 | Same flow: Enter on Show lesson outline opened the Read drawer purely by keyboard; initial focus on Hide lesson outline (48x40), course outline rows 40 high. |
| `learner-read-course-map-390.png` | 390x900 | Read drawer footer: Course map link focused by keyboard with focus ring and 40px target (104.4x40). |
| `learner-read-mode-nav-1440.png` | 1440x900 | Read face after Enter on a Read outline link; URL kept `?mode=lesson` and the page stayed on the Read face (lesson 3). |
| `learner-guided-mode-nav-1440.png` | 1440x900 | Guided face after Enter on a map outline link; URL kept `?mode=tutor` and the page stayed on the Guided face (lesson 3). |

## Keyboard + pointer self-test (28/28 PASS in the real browser)

| Group | Check | Result / observed |
|---|---|---|
| `read390Menu` | Enter on Show lesson outline | **PASS** - drawer visible, dialog label `Lesson outline`, menu closed. |
| `read390Menu` | Space on Show lesson outline | **PASS** - drawer visible, dialog label `Lesson outline`, menu closed. |
| `read390Menu` | Enter on Show tutor | **PASS** - `#lesson-chat` visible, dialog label `Tutor panel`, menu closed. |
| `read390Menu` | Space on Show tutor | **PASS** - `#lesson-chat` visible, menu closed. |
| `read390Menu` | Enter on Focus mode | **PASS** - `Focus mode` `aria-pressed="true"`, menu closed. |
| `read390Menu` | Space on Focus mode | **PASS** - `Focus mode` `aria-pressed="true"`, menu closed. |
| `read390Pointer` | Pointer Show lesson outline / Show tutor / Focus mode | **PASS** - all three act and the menu closes. |
| `learnerRead390` | Enter on Show lesson outline from keyboard-focused menu | **PASS** - drawer dialog attrs present, focus inside drawer; menu item had focus before activation. |
| `learnerRead390` | Read drawer controls >=40 including Course map | **PASS** - 7 visible controls, min 48x40, `under40=[]`, Course map 104.4x40. |
| `learnerRead390` | Course map reachable by keyboard | **PASS** - focus-visible true, rect 104.4x40, inside `#lesson-outline`. |
| `builder390` | Keyboard-opened drawer enters focus + focus ring | **PASS** - initial focus Block Library tab inside `#builder-outline`; reached module drag handle with `focusVisible=true`. |
| `builder390` | Dialog contract + selected row `aria-current` | **PASS** - `role=dialog`, `aria-modal=true`, `aria-label=Block Library`, `tabIndex=-1`; selected row `aria-current=true`. |
| `builder390` | All visible drawer outline controls >=40x40 | **PASS** - 29 controls, min 40x40, `under40=[]`. |
| `builder390` | Lesson rows >=48 baseline | **PASS** - minimum lesson row height 52. |
| `builder390Keys` | Focus enters dialog; Tab/Shift+Tab wrap | **PASS** - forward walk wrapped to first after visiting all drawer controls; every step stayed inside; Shift+Tab from first landed on Add module. |
| `builder390Keys` | Escape closes + returns focus to More actions | **PASS** - drawer gone, `document.activeElement` aria-label `More actions`. |
| `builder390Keys` | Keyboard Enter on lesson title updates `aria-current` | **PASS** - only `Practice makes progress` carries `aria-current=true` after Enter. |
| `builder390Pointer` | Pointer opens drawer + selects lesson -> `aria-current` | **PASS** - `Your first change` row carries `aria-current=true`. |
| `builder1440` | Selected row `aria-current`; static column no dialog | **PASS** - selected `Reading the outline` row `aria-current=true`; `role/ariaModal/tabIndex` all null. |
| `modeLinks` | Read outline href + navigation keeps `?mode=lesson` / Read face | **PASS** - URL kept `?mode=lesson`; `#lesson-outline` visible; `#guided-lesson-map` count 0. |
| `modeLinks` | Guided map href + navigation keeps `?mode=tutor` / Guided face | **PASS** - URL kept `?mode=tutor`; map and transcript visible. |
| `preview1440` | Existing Preview Enter/Space selection + `aria-current` | **PASS** - heading and single `aria-current=true` moved on Enter and Space. |
| `preview390` | Existing Preview sheet Enter open, Escape restore, Enter select | **PASS** - dialog opened with focus inside; Escape closed and restored `Course outline`; Enter selected lesson and closed sheet. |
| `guided1440` | Existing map group Enter/Space + current link `aria-current=page` | **PASS** - group expanded on Enter, collapsed on Space; current lesson link kept `aria-current=page`. |
| `guided390` | Existing Lesson context sheet Enter open, group toggle, Escape restore | **PASS** - sheet opened, group expanded, Escape closed and restored the `Lesson context` trigger. |
| `learnerRead1440` | Existing Read outline focus semantics + Enter navigation | **PASS** - one current link with `aria-current=page`; Enter navigated to lesson 3. |

### Not verified / limits

- Reads are seed-mocked in Playwright against the production build; the real API,
  database, auth session persistence and write paths were not exercised.
- Only bundled Chromium 143 headless was driven; Firefox, Safari/WebKit, Edge, real touch
  hardware and real screen-reader software were not tested.
- Sizes were measured under the default `pop` theme (`--control-height: 40px`). The
  `mytutor` and `mytutor-contrast` themes define their control-height token as 36px, so
  `min-h-control` follows those themes rather than forcing 40px there; this run did not
  measure those themes.
- Targeted 7 test files (116 tests), typecheck, eslint (0 errors), i18n parity/audit,
  tokens/boundaries/size/contracts/architecture and one production build + route budgets
  passed locally. The full unit suite and `check-pr` were not run (per task: do not run
  `check-pr`); CI on the pushed PR head is the merge gate.
- No before-production-build screenshots were captured; before sizes come from item 73's
  recorded measurements. This evidence is after-only.
