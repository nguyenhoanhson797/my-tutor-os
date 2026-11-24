# Lesson player focus layout — report

- **PR:** https://github.com/nguyenhoanhson797/my-tutor-os/pull/121 (base `nguyenhoanhson797/gar` at `e733bd5`, stacked on #117; merge #117 first)
- **Code head:** `7570be9` on the rebased base; the evidence report is docs-only on top
- **Branch:** `nguyenhoanhson797/lesson-focus`
- **Screenshots:** [`README.md`](./README.md), 11 images in this folder
- **Not merged.** Owner approves the screenshots before the CTO merges.

## What changed, per piece

| Piece | Change |
| --- | --- |
| Route chrome | `isLessonPlayerRoute()` matches `/learn/courses/<e>/lessons/<l>`. `ProductAppShell` passes `chromeless`, `ownHeader` and `fullBleed` there, so the global top bar and Learn rail are not drawn and the page owns the viewport. The standing unverified-email banner is skipped on this full-bleed route, like the studio. |
| Compact bar | New `LessonChrome`: back to course, course + lesson, `{{done}} of {{total}} blocks completed`, the progress bar, previous/next lesson, Read/Guided, outline toggle, tutor toggle and focus toggle. Wraps to two rows at 390; every control has an accessible name and `aria-expanded`/`aria-pressed` state. |
| Outline | New `shared/ui/LessonOutline`, lifted from the preview-outline worker's `PreviewOutline` (same props plus optional `hrefForLesson`). Player panel `LessonOutlinePanel` maps release modules/lessons, marks the open lesson `aria-current="page"`, links each lesson and keeps a Course map link. Collapses to a 48px rail from 1024px, drawer below. |
| Tutor | `TutorDock` gains `framed` and `onClose`; the same component now lives in a right panel (column from 1440px, overlay drawer below). Chat, notes and practice are unchanged. `AiTutorDrawer` is deleted. |
| Focus | `SHORTCUTS.lessonFocus` (`Ctrl+.` / `⌘+.`) added to the shared registry; `LessonLayoutProvider` toggles focus, `Esc` closes a drawer and leaves focus, and a popup keeps the shortcut out. Focus hides both panels; the bar stays. |
| Width / scroll | The frame is a flex row: fixed panels, one `min-w-0 flex-1 overflow-y-auto` lesson column. Prose blocks cap at `max-w-reading` (760px), media/code use `max-w-content-feature`; the sheet itself is `max-w-content-feature w-full`. Toggling a panel does not remount the column, so scroll position is kept. |
| Accessibility | Drawer panels become `role="dialog" aria-modal="true"` and use `useDrawerFocus`: focus moves in, Tab cycles, closing restores the toggle that opened it. Columns stay out of the trap. |
| Guided face | `TutorTranscript` gains a back-to-course link because the route no longer draws the global header; it is named "Back to course overview" so the closing card keeps the single "Back to course" link. |
| Shared UI | `LessonOutline` exported from `shared/ui/index.ts`, registered in `shared/ui/registry.ts`, shown in the design gallery. |
| i18n | 8 keys in all 7 locales: `Lesson outline`, `Show lesson outline`, `Hide lesson outline`, `Show tutor`, `Hide tutor`, `Tutor panel`, `The course outline is unavailable.`, `Back to course overview`. |

No studio files, `PreviewTab`, builder data path, backend, `/settings/agent`, Docker or the owner's database were touched.

## Checks (local, on the head above)

| Check | Result |
| --- | --- |
| `npm run typecheck` | ✅ |
| `npx vitest run tests/learner-player tests/tutor` | ✅ **107 passed** in 9 files, including `thread-view` (the duplicate "Back to course" link case) |
| `npx vitest run` learner player + shell specs | ✅ **55 passed** in 5 files (`lesson-layout`, `player`, `tutor-dock`, platform `shell`, `studio-header`); the new layout spec has 8 tests |
| `npx eslint` on every changed file | ✅ |
| `npm run i18n:parity` | ✅ |
| `npm run boundaries:check` | ✅ 0 new feature edges (45 known) |
| `npm run architecture:check` | ✅ 568 modules, no violations |
| `npm run size:check` | ✅ (524 files, 0 over 700; #120's split brought `useCourseDraft.ts` back under the limit) |
| `npm run tokens:check` | ✅ |
| `npm run i18n:audit` | ⚠️ exit 1 from the same 3 missing keys as the base branch (`Course build`, `Hide details`, `Show details`); no new key is missing |

GitHub reports no checks on the branch (`gh pr checks` says "no checks reported"), so the table above is the evidence.

## Screenshots and how they were made

See [`README.md`](./README.md) for the per-image line. Summary:

- **Before:** owner's running web on `127.0.0.1:53000`, read-only page GETs.
- **After:** this branch on a local `next dev` at `127.0.0.1:3300`, isolated `.next-capture`, then stopped; `tsconfig.json` and `next-env.d.ts` were restored to their committed bytes.
- Every `/api/v1/**` request was fulfilled in the browser from a fixture session/enrollment/release/lesson, so there was no sign-in and no write to the owner's API or database. Both sets use the same fixture lesson and `?mode=lesson`, so they compare like for like.
- There is no before focus shot: the player had no focus mode. `Ctrl+.` did nothing on the before page.

## Notes for the rebase

- PR #119 (`nguyenhoanhson797/preview-outline`, head `a93c0e1`) still has `features/studio/outline/PreviewOutline.tsx` with exactly `{ modules, selectedLessonId, onSelectLesson, showHeading }`. `shared/ui/LessonOutline` is a lift of that component with the same props plus optional `hrefForLesson`/`className`; consolidating the two is a follow-up after both land, not a blocker here. The player does not import the studio file, so the boundary is clean.
- #117 is now at `e733bd5` (rebased on #120's split, merged as `fe0762f`). Merge #117 first, then retarget this PR to `main`; the only shared file touched from #117's set is `shared/ui/shortcuts.ts` (new `lessonFocus` key, additive).
- Issue 49 is split: #117 did the builder (first half), this is the learner player (second half).
