# Lesson player focus layout — report

- **PR:** https://github.com/nguyenhoanhson797/my-tutor-os/pull/121 (rebased onto the #117 head `c5aa564`; merge #117 first)
- **Branch:** `nguyenhoanhson797/lesson-focus`
- **Screenshots:** [`README.md`](./README.md), 11 images in this folder
- **Not merged.** Owner approves the screenshots before the engineering lead merges.

## What changed, per piece

| Piece | Change |
| --- | --- |
| Route chrome | `isLessonPlayerRoute()` matches `/learn/courses/<e>/lessons/<l>`. `ProductAppShell` passes `chromeless`, `ownHeader` and `fullBleed` there, so the global top bar and Learn rail are not drawn and the page owns the viewport. The standing unverified-email banner is skipped on this full-bleed route, like the studio. |
| Compact bar | New `LessonChrome`: **one 48px row at every width**. Back to course, course + lesson, the progress cluster (a `2/7` count on a phone, the sentence plus the bar from 1024px), `Read`/`Guided`, and from 1024px previous/next, the outline and tutor toggles and focus. Below 1024px those four fold into a `More actions` overflow menu whose items are 40px tall, so the bar keeps the studio's slim pattern and a phone never wraps to a second row. Every control has an accessible name and `aria-expanded`/`aria-pressed` state; opening a drawer from the menu hands focus back to the bar button so the drawer's focus return still lands on a control. |
| Outline | New `shared/ui/LessonOutline`, lifted from the preview-outline worker's `PreviewOutline` (same props plus optional `hrefForLesson`). Player panel `LessonOutlinePanel` maps release modules/lessons, marks the open lesson `aria-current="page"`, links each lesson and keeps a Course map link. Rows are 40px tall on a phone and tighten from `lg`. Collapses to a 48px rail from 1024px, drawer below. |
| Tutor | `TutorDock` gains `framed` and `onClose`; the same component now lives in a right panel (column from 1440px, overlay drawer below). Its header is now one row: the `Tutor`/`Notes` tabs and the close control, with the separate `AI Tutor` title row gone. Chat, notes and practice are unchanged. `AiTutorDrawer` is deleted. |
| Focus | `SHORTCUTS.lessonFocus` (`Ctrl+.` / `⌘+.`) added to the shared registry; `LessonLayoutProvider` toggles focus, `Esc` closes a drawer and leaves focus, and a popup keeps the shortcut out. Focus hides both panels; the bar stays and keeps focus available inline. |
| Width / scroll | The frame is a flex row: fixed panels, one `min-w-0 flex-1 overflow-y-auto` lesson column. Prose blocks cap at `max-w-reading` (760px), media/code use `max-w-content-feature`; the sheet itself is `max-w-content-feature w-full`. Toggling a panel does not remount the column, so scroll position is kept. |
| Accessibility | Drawer panels become `role="dialog" aria-modal="true"` and use `useDrawerFocus`: focus moves in, Tab cycles, closing restores the toggle that opened it. Columns stay out of the trap. Bar controls, menu items and outline rows are at least 40px on a phone. |
| Guided face | `TutorTranscript` gains a back-to-course link because the route no longer draws the global header; it is named "Back to course overview" so the closing card keeps the single "Back to course" link. |
| Shared UI | `LessonOutline` exported from `shared/ui/index.ts`, registered in `shared/ui/registry.ts`, shown in the design gallery. |
| i18n | 8 keys in all 7 locales: `Lesson outline`, `Show lesson outline`, `Hide lesson outline`, `Show tutor`, `Hide tutor`, `Tutor panel`, `The course outline is unavailable.`, `Back to course overview`. No new key was added by the compact bar (its menu reuses the existing labels plus `More actions`). |

No studio files, `PreviewTab`, builder data path, backend, `/settings/agent`, Docker or the owner's database were touched.

## Checks (local, on this head)

| Check | Result |
| --- | --- |
| `npm run typecheck` | ✅ |
| `npx vitest run tests/learner-player tests/product-shell tests/tutor` | ✅ **255 passed** in 20 files, including `lesson-layout` (9 tests, one new: the one-row bar plus overflow menu), `player`, `tutor-dock` (one new: the single tutor header row), platform `shell`, `studio-header` and `thread-view` |
| `npx eslint` on every changed file | ✅ |
| `npm run i18n:check` | ✅ parity OK; audit passes on this base (every locale at 100% of used keys) |

The wider gates (`boundaries:check`, `architecture:check`, `size:check`,
`tokens:check`) passed on the previous head; this pass changed four player/UI
files and two specs, and the checks above are what ran against this head.

## Screenshots and how they were made

See [`README.md`](./README.md) for the per-image line. Summary:

- **Before:** owner's running web on `127.0.0.1:53000`, read-only page GETs.
- **After:** this branch on a local `next dev` at `127.0.0.1:3302`, isolated `.next-evidence`, then stopped; `tsconfig.json` and `next-env.d.ts` were restored to their committed bytes.
- Every `/api/v1/**` request was fulfilled in the browser from a fixture session/enrollment/release/lesson, so there was no sign-in and no write to the owner's API or database. Both sets use the same fixture lesson and `?mode=lesson`, so they compare like for like.
- There is no before focus shot: the player had no focus mode. `Ctrl+.` did nothing on the before page.

## Notes for the rebase

- PR #119 (`nguyenhoanhson797/preview-outline`, head `e2b1812`) still has `features/studio/outline/PreviewOutline.tsx` with `{ modules, selectedLessonId, onSelectLesson, showHeading }`. `shared/ui/LessonOutline` is a lift of that component with the same props plus optional `hrefForLesson`/`className`; consolidating the two is a follow-up after both land, not a blocker here. The player does not import the studio file, so the boundary is clean.
- #117 is now at `c5aa564`. Merge #117 first, then retarget this PR to `main`; the only shared file touched from #117's set is `shared/ui/shortcuts.ts` (new `lessonFocus` key, additive).
- Issue 49 is split: #117 did the builder (first half), this is the learner player (second half).
