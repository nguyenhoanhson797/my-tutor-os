# Review wave B3 - builder Preview renders through the learner lesson layout

One PR for the owner-review batch: issue **594** on the builder's Preview surface.

- Branch: `nguyenhoanhson797/wave-b3-preview-layout`
- Base at branch creation: `6385fdd2a58f329393655a8b0471134e9a93d2a5` (`origin/main`; the merge base is still this commit)
- `origin/main` moved after the branch was cut to `1397817a436a9abfbc08da36b35267d751dd76e9` (one backend/agent commit, item 596, no web file). The branch was not rebased.
- Code head: `290347b01dccd680a7b5374f0e1de985c5fdc487`; this evidence folder is the next commit.
- Worktree: `D:/orca/workspaces/my-tutor-os/wave-b3`

## The issue, and where the spec came from

`gh issue view 594 -R nguyenhoanhson797/my-tutor-os` answers "Could not resolve
to an issue or pull request with the number of 594" (the public mirror's counter
ends before this review batch), so the work follows the CTO brief:

> 594: the builder's Preview tab must render through the SAME lesson
> layout/component as the learner route, so the outline is fixed vs float in the
> same cases and the spacings are identical. Check at 1440 and 390.

## What changed

Before, the Preview had its own lesson surface: a `max-w-6xl` grid with an
18rem outline card, a separate bottom-sheet outline on phones and a hand-built
article card with `space-y-4`. The learner route had `LessonLayout` (compact
bar, outline column/drawer, article, tutor column), so the two could drift.

The lesson stage is now one shared component set under `shared/lesson/`:

- `LessonFrame.tsx` owns the stage: the outline is a fixed column from 1024px
  (`lg:static lg:w-studio-outline-width`) and a focus-trapped overlay drawer
  below it (`absolute ... w-block-drawer`, `role="dialog"`, `aria-modal`), the
  lesson is the flexible scroller, and the tutor column/rail is optional. Both
  surfaces render this frame, so the breakpoints cannot diverge.
- `LessonOutlinePanel.tsx` is the one outline body (header, hide control,
  padding, rows). The learner passes link rows with prefetch and the course-map
  footer; the Preview passes picker rows.
- `lessonReading.tsx` is the one reading measure: the beam
  (`max-w-content-feature px-4 py-6 sm:px-6 lg:py-8`), the sheet
  (`mt-6 space-y-6 rounded-card border bg-card p-panel`) and each block's box
  (`id=block-…`, `scroll-mt-6`, reading vs content-feature width). `LessonArticle`
  and the Preview both use them.
- `LessonLayoutContext.tsx` and `lessonBlockWidth.ts` moved out of
  `features/player`, so both features read the same breakpoints and width rule
  without a feature-to-feature import.

The Preview keeps its data source (`/courses/{id}/preview`), its description
disclosure, its lesson picker and a `Course outline` opener below `lg` (it has
no second bar to open the drawer from). Its body is edge-to-edge on a phone
(`p-0 md:p-6` in the studio body, banner still padded), because the learner
route is full-bleed and the studio's 16px phone padding made every measured
box 32px narrower. From `md` the studio inset stays. The learner route keeps
its chrome, tutor, quiz practice, notes and footer.

## Tests

From `monolith/application/web`, vitest 4.1.11, `--maxWorkers=1`.

| Run | Result |
|---|---|
| `typecheck` (first) | 1 error: `LessonLayout.tsx` used `lessonHref` without importing it (my composition bug); fixed |
| `tabs`, `preview-shell`, `lesson-layout`, `experience` (first) | 3 files / 39 tests passed + forks-worker startup flake on `tabs` |
| the same set (retry) | 4 files / 64 tests passed |
| after the phone-padding change: `tabs`, `preview-shell`, `studio-shell`, `studio-one-bar`, `antd-free-shell`, `lesson-layout` | 5 files / 64 tests passed + forks-worker startup flake on `lesson-layout` |
| `lesson-layout` (retry) | 1 file / 18 tests passed |

New cases in `tabs.spec.tsx`:

- the outline is the fixed frame column from `lg`, open by default, and hiding
  it leaves the frame's rail button;
- every preview block sits in the learner's block box and sheet
  (`max-w-reading` for prose, `max-w-content-feature` for flashcards, one
  `mt-6 space-y-6 ... p-panel` parent);
- the phone drawer traps focus and returns it to the opener on Escape.

Existing preview cases were adapted to the shared frame (the drawer is now the
frame's `Lesson outline`, rows are the same `OutlineRow`s), not removed; the
`preview-shell` case renders at a wide viewport so the frame's column is
measured. No existing assertion was weakened.

## Checks

| Command | Result |
|---|---|
| `npm run typecheck` | pass (after the import fix; again after the padding change) |
| `npm run lint` | pass: 0 errors, 112 warnings (all pre-existing) |
| `npm run build` | pass, twice (the final build after the padding change) |
| `npm run perf:check` | pass, 9/9 rows, constants unchanged (`scripts/route_budgets.mjs` untouched) |
| `npm run test:node` | 343 passed |
| `tokens:check`, `contracts:check`, `architecture:check`, `boundaries:check`, `size:check`, `i18n:check` | all pass (i18n audit lists only pre-existing literals) |

### Route budgets

Final production build, raw production JS (framework and root app shell
excluded):

| Route | Measured | Budget |
|---|---:|---:|
| `/learn/today` | 133KB | 214KB |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | 118KB | 321KB |
| `/settings/[section]` | 111KB | 117KB |
| `/discover` | 45KB | 45KB (not grown) |
| `/create/courses/[courseId]/[tab]` (builder) | 153KB | 1230KB |
| `/learn/courses` | 35KB | 37KB |
| `/learn/progress` | 15KB | 15KB (not grown) |
| `/learn/planner` | 63KB | 65KB |
| root-app-shell | 404KB | 1369KB |

## Browser evidence

`browser-evidence.mjs` starts the production artifact (`next start`, hidden,
`windowsHide`, random free port) and drives headless Chromium. Every `/api/**`
request is fulfilled by Playwright from seeds (course draft, preview payload,
release, enrollment, lesson reader, bootstrap, agent status); no backend,
database, Docker stack or owner data is contacted. `browser-evidence.json` is
the record; `screenshots/` holds the captures; `logs/next-server.log` is the
server output. Viewports 1440x900 and 390x844, device pixel ratio 1.

Every check is true on both viewports (`ok: true`, `failures: []`, zero
unseeded API calls, zero console errors, zero page errors):

| Check | 1440x900 | 390x844 |
|---|---|---|
| Outline position, Preview / learner | `static` / `static`, both 260px | open drawer `absolute` / `absolute`, both 359px, `dialog`, `aria-modal=true`, one scrim |
| Beam padding (T/R/B/L) | 32/24/32/24 both | 24/16/24/16 both |
| Beam max-width | 1180px both | 1180px both |
| Sheet margin-top / padding / radius | 24 / 24 / 12 both | 24 / 24 / 12 both |
| Sheet width | 1084 both | 358 both |
| Gap between blocks (6 gaps) | 24px each both | 24px each both |
| Block widths (7 blocks) | 760, 760, 1034, 760, 760, 760, 760 both | 308 each both |
| Block max-widths | 760px reading blocks, 1180px flashcards, both | same |
| Keyboard path | - | focus-visible on the opener, 2px solid outline, focus moves into the drawer (Hide lesson outline), Shift+Tab stays inside, Escape returns focus to Course outline |
| Horizontal overflow | none (scrollWidth 1440) | none (scrollWidth 390) |
| Console / page errors | 0 / 0 | 0 / 0 |
| Unseeded API calls | 0 | 0 |

At 1440 the learner's tutor column was closed for the width comparison (it is
the only column the Preview does not draw); with it open the learner main column
is narrower by that panel, which is a surface difference, not a layout rule.
The Preview frame keeps the studio's 24px inset at 1440 while the learner starts
at 0; widths, paddings and gaps still measure the same. At 390 both start at 0.

Screenshots: `preview-1440.png`, `learner-1440.png`, `preview-390.png`,
`learner-390.png`, `preview-390-keyboard-focus.png`,
`preview-390-outline-open.png`, `preview-390-after-escape.png`,
`learner-390-outline.png`.

### Self-judge

The issue is covered: the Preview mounts the same `LessonFrame` as the learner
route, the outline is fixed from 1024px and floats below it on both, and every
measured reading box (beam padding, sheet padding/radius/margin/gaps, block ids,
max widths and widths) is identical at 1440 and 390, including the drawer's 92%
width on a phone. Keyboard focus is visible, trapped in the drawer, and returns
to the opener; nothing overflows and no request is unseeded. What the evidence
cannot show is a visual taste judgment beyond those boxes, or a real touch
device: the 390 captures are headless Chromium at phone width.

## RAM samples

Free physical memory immediately before each stage (gate 3072 MB):

| Stage | Free MB | Result |
|---|---:|---|
| `npm ci` | 2553 | **below the gate (deviation)**; installed 1205 packages in 24m |
| typecheck (first) | 3503 | import error, fixed |
| typecheck (retry) | 3704 | pass |
| targeted vitest (first) | 3806 | 3 files / 39 passed + worker flake |
| targeted vitest retry | 3627 | 4 files / 64 passed |
| lint | 3701 | 0 errors, 112 warnings |
| production build (first) | 3646 | pass |
| perf:check (first) | 3853 | 9/9 |
| browser evidence (before fix, run 1) | 3977 | 3 mobile width checks failed |
| browser evidence (before fix, run 2) | 3978 | same 3 failed |
| typecheck (after padding change) | 3927 | pass |
| targeted vitest (final) | 3895 | 5 files / 64 passed + worker flake |
| targeted vitest retry (final) | 3750 | 1 file / 18 passed |
| lint (final) | 3903 | 0 errors, 112 warnings |
| production build (final) | 4159 | pass |
| perf:check (final) | 4020 | 9/9 |
| node tests | 3223 | 343 passed |
| browser evidence (recorded) | 3451 | ok |
| browser evidence (recorded, full head) | 3347 | ok |
| after teardown | 3283 | idle |

## Deviations

1. **Issue not readable.** The public mirror does not carry issue 594; the
   implementation follows the CTO brief.
2. **`npm ci` started below the RAM gate.** The sample immediately before it
   read 2553 MB free (gate 3072 MB) and the install completed anyway (1205
   packages, 24m). It is recorded rather than dropped; every stage after it was
   gated again, and the batch parked once until the coordinator's GO.
3. **Two production builds.** The first was green, then the 390 comparison
   showed the studio's 16px phone padding made the Preview 32px narrower than
   the learner route; the padding fix was made and the final build is the one
   the recorded evidence runs on. Both builds and both budget runs were green.
4. **Two discarded evidence runs.** Before the padding fix, both runs failed
   exactly `sameSheetWidth`, `sameBlockWidths` and `drawerWidthSame` at 390
   (the outer padding only). Their JSON was overwritten by the recorded run;
   the measured values are in this README's deviation note, not claimed as
   green.
5. **Forks-worker startup flakes.** Twice (`tabs`, then `lesson-layout`)
   vitest could not start a worker ("Timeout waiting for worker to respond");
   each was retried once and passed. Logs are in `logs/`.
6. **`origin/main` moved** after branch creation (backend-only item 596). No
   web file is touched, so the branch was not rebased; the merge base remains
   `6385fdd2a5`.
7. **The full `npm run test:unit` suite was not run** - targeted specs plus the
   node suite only; CI's web vitest shards cover the rest.
8. **1440 frame origin.** The Preview keeps the studio's 24px inset at 1440
   (the learner frame starts at 0). All widths and internal spacings match; the
   origin differs because of the surrounding studio chrome.

## Teardown

The evidence script starts the Next server hidden and kills that exact child
PID after closing its Chromium; it never touches another process. After the
recorded run: no listener on the evidence port (50069), no
`next`/Chromium process of this batch, and the only node processes left are two
unrelated ones started at 20:12 by other agents (PIDs 4200 and 22464). The
working tree holds the code commit `290347b01d` plus this evidence folder.
Final sample: **3283 MB free**.

## PR

- https://github.com/nguyenhoanhson797/my-tutor-os/pull/588
- Code head: `290347b01dccd680a7b5374f0e1de985c5fdc487`; the PR head after this
  evidence commit is on the PR page.
- Changed files: 14 (5 new/moved shared lesson files, 9 web code/test files;
  see `git show --stat 290347b01d`) plus this evidence folder.
- CI: every job passed on this branch (`Web checks`, `Web build`, `Web lint`,
  `Web static checks`, `Web typecheck`, `Web vitest shards 1-4`, `Desktop tests
  (Windows)` and the backend jobs); the result for the exact head is in the
  PR's checks tab.
