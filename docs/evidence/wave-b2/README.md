# Review wave B2 - block editor inline edit, block-aware toolbar, edge menus

One PR for the owner-review batch: issues **584, 585, 590, 591, 593**, all on the
studio block canvas (builder), with the shared dropdown primitive behind the
overflow menus.

- Branch: `nguyenhoanhson797/wave-b2-editor-toolbar`
- Base at branch creation: `8c9d6fcfb9d31d678958317d7f2c69f7d521b87f` (`origin/main`, confirmed by `git merge-base` before pushing)
- Code head captured in `browser-evidence.json`: `3e50a86f23ee892b308003eba5a0c0af29f3dd75`
- `origin/main` moved after the branch was cut (three agent/provider commits that touch no web file; `142935c197` when the batch started, `6385fdd2a5` when checked again before the push), so the branch was not rebased; the merge base is still the recorded base.

## The issues, and where the spec came from

The public mirror does not carry this review batch: `gh issue view 584` resolves
to an unrelated desktop settings issue, `585` to the wave B1 outline issue, and
`590`, `591`, `593` do not resolve at all. The work therefore follows the CTO
brief (quoted per issue below), not the mirror.

| Issue | Brief | What was wrong in the code |
|---|---|---|
| 585 | No extra padding band above an inline-edited block; the toolbar overlays the block instead of pushing it down. | `CanvasBlock` gave the selected block's content wrapper `pt-10` (40px) while the action bar was already `absolute -top-4`, so the block grew an empty band. |
| 590 | Click-away exits inline edit for all block types (Escape kept; no silent loss of the edit). | Selection only changed when another card was clicked. Clicking the hero, a panel or empty canvas left the editor open, and Escape had no canvas-level exit. |
| 591 | All inner cards/rows share one full content width across block types (no narrower inner card on some types). | `blockWidth.ts` split types into `max-w-reading` (prose) and `max-w-content-feature` (media), so a heading was narrower than the quiz under it. The true/false answer buttons also shrank to their text. |
| 593 | Block-aware floating toolbar: heading levels H1/H2/H3 live there, list types, etc.; remove the in-block duplicates; keep the generic move/duplicate/delete. | The floating bar only knew rich-text actions; the heading block repeated a level select inside the card, and the numbered list was buried in the overflow menu. |
| 584 | The overflow menu stays inside the viewport (right-align/flip near the edge, scrollable when long). | The compat `Dropdown` always opened below and to the left of its trigger with no height cap, so a right-edge or bottom-edge trigger pushed the menu off screen and a 16-item menu ran past the viewport. |

## What changed

### 585 - no padding band

`features/studio/canvas/CanvasBlock.tsx`: the content wrapper is always
`px-1 py-1`. The action bar keeps its absolute `-top-4 right-3` position, so it
overlays the card's top edge instead of reserving a band. Measured in the
production build at both viewports: `padding-top: 4px`, card-top to content-top
`1px` (the border), action bar bottom below content top (overlap true).

### 590 - one exit contract for every block type

`features/studio/canvas/CanvasDnd.tsx`: while a block is selected, a
document-level capture `pointerdown` and a `keydown` handle the exit.

- A pointer outside the edited card (and outside menus, dialogs, listboxes,
  the floating format bar) ends the edit.
- The focused element is blurred first, so an inline field commits through its
  own `onBlur` before the editor unmounts. Nothing is dropped silently.
- Escape is kept; a menu or dialog gets the first Escape, the next one leaves.
- The contract lives in the canvas, not in any editor, so it covers all 16 block
  types. The spec exercises every type.

### 591 - one content width

- `features/studio/canvas/blockWidth.ts` is removed; every canvas block is
  `max-w-content-feature`, the same measure as the lesson hero.
- `quizEditors.tsx`: the true/false answer buttons are `flex-1`, so they share the
  full row instead of shrinking to their labels.
- The learner player keeps its reading measure (`features/player/lessonBlockWidth.ts`
  is untouched and its spec still pins prose at `max-w-reading`): this issue is
  about the editing canvas.
- Measured in the build: every block's first inner row is 786px at 1440 and
  340px at 390 - seven blocks, one width, delta 8px to the padded wrapper for all.

### 593 - block-aware floating toolbar

- `toolbar/format-context.tsx`: a registration now carries an optional text
  `target` and optional block `controls` (`id`, translated `label`, short `text`,
  `active`, `run`). The bar renders whatever the focused block editor registers.
- `toolbar/FloatingFormatBar.tsx`:
  - Heading level controls render as `H2`/`H3`/`H4` with `aria-pressed`, a
    translated accessible name ("Heading 2"…) and a visible pressed style
    (`aria-pressed:bg-muted`).
  - The numbered list moved from the overflow menu into the bar, next to the
    bullet list. The overflow keeps underline and strike.
  - The bar is the same geometry, but its widest case is re-estimated at 320px.
  - The block's heading contract is `level: 2 | 3 | 4` (`shared/contracts/platform.ts`);
    h1 is the lesson title, so the bar offers exactly the levels the block has.
- `editors/textEditors.tsx` (`HeadingEditor`): registers its level controls while
  the heading field has focus and anchors them to the field. The in-block level
  select is removed - one control, one place.
- The generic block actions (drag, add, style, duplicate, delete, move) stay in
  `CanvasBlock`'s action bar, untouched.

### 584 - dropdowns stay in the viewport

`shared/ui/antd-compat/menu.tsx`:

- `menuPlacement(triggerRect, viewport, preferRight)` (pure, exported):
  right-aligns when the trigger is within a menu width of the right edge or when
  the caller asked for `bottomRight`; flips above the trigger when there is more
  room above; caps the height to the room on the opening side.
- The menu measures its trigger in the opening gesture (not in an effect) and
  applies `max-height` + `overflow-y: auto`, capped at 320px. A menu that hosts a
  submenu is left unscrollable so the submenu is not clipped.
- `StudioShell` overflow and every `CanvasBlock` action menu use
  `placement="bottomRight"`.

## Tests

From `monolith/application/web`, Node 22.16.0, `--maxWorkers=1`.

| Run | Result |
|---|---|
| `tests/studio/canvas.spec.tsx`, `tests/studio/floating-format-bar.spec.tsx`, `tests/studio/editors.spec.tsx`, `tests/shared-antd/dropdown-placement.spec.tsx` (first) | 59/62 passed; the 3 failures were bugs in my new tests (two used the wrong fixture block, one read the wrong menu ancestor), fixed without weakening an assertion |
| `tests/studio/canvas.spec.tsx`, `tests/shared-antd/dropdown-placement.spec.tsx` (after fixes) | 2 files, 38 passed |
| `tests/studio` + `tests/shared-antd` (whole area) | 42 files, 416 passed |
| Final targeted run after the pressed-style tweak | 2 files, 18 passed, then the known forks-worker startup flake on the third file ("Timeout waiting for worker to respond"); one retry of `dropdown-placement` passed 5/5 |

New cases:

- `canvas.spec.tsx`: every block type gets the full content width; the edited
  block keeps its siblings' padding (no `pt-10`); click-away commits the focused
  field before deselecting (dispatch order asserted), keeps the editor for a
  pointer inside it, exits on Escape, and exits on click-away for every entry in
  `BLOCK_TYPES`.
- `floating-format-bar.spec.tsx`: block controls render with their pressed state
  and run; list types live in the bar and not in the overflow; a heading block
  edits its level from the bar and no longer has the in-block select.
- `shared-antd/dropdown-placement.spec.tsx`: right-edge alignment, explicit
  right placement, upward flip, height cap; a rendered long menu is right-aligned
  and scrollable; a menu with a submenu is not scroll-capped.

No existing assertion was changed or removed.

## Checks

| Command | Result |
|---|---|
| `node ./scripts/typecheck.mjs` (before and after the final tweak) | pass, exit 0 |
| `eslint` on the changed files (and again on `FloatingFormatBar.tsx`) | exit 0, no findings |
| `node ./scripts/i18n_parity.mjs` | OK |
| `node ./scripts/i18n_audit.mjs` | exit 0, no finding for a touched file (no new locale key was needed; H2/H3/H4 are tokens, the accessible names reuse "Heading 2/3/4") |
| `node ./scripts/build.mjs` | pass (two builds, see Deviations) |
| `node ./scripts/route_budgets.mjs` | all 9 rows green, constants unchanged |

Route budgets from the final build (raw production JS, framework and root app
shell excluded):

| Route | Measured | Budget |
|---|---:|---:|
| `/learn/today` | 131KB | 214KB |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | 117KB | 321KB |
| `/settings/[section]` | 111KB | 117KB |
| `/discover` | 45KB | 45KB |
| `/create/courses/[courseId]/[tab]` (builder) | 144KB | 1230KB |
| `/learn/courses` | 35KB | 37KB |
| `/learn/progress` | 15KB | 15KB |
| `/learn/planner` | 63KB | 65KB |
| root-app-shell | 405KB | 1369KB |

`/discover` (45/45) and `/learn/progress` (15/15) did not grow; the builder is
144KB of its 1230KB budget. `scripts/route_budgets.mjs` was not edited.

## Browser evidence

`browser-evidence.mjs` starts the production artifact (`next start`, hidden)
against seeds only - every `/api/**` request is fulfilled by Playwright, with no
backend, database, Docker stack or owner data. `browser-evidence.json` is the
record; `screenshots/` holds the captures; `logs/next-server.log` is the server
output. Headless Chromium, 1440x900 and 390x844.

Every check below is true on both viewports (`ok: true`, `failures: []`,
`unseeded: []`, zero console errors, zero page errors):

| Check | 1440x900 | 390x844 |
|---|---|---|
| No padding band (padding-top / card-to-content / bar overlaps) | 4px / 1px / true | 4px / 1px / true |
| One content width across 7 block types | 786px each | 340px each |
| Click-away exits and keeps content | 7/7 | 7/7 |
| Block-aware heading bar (H2/H3/H4, pressed, commit) | 3 buttons, H4 pressed after click, level 4 committed, 0 in-block selects | same |
| List types in bar, not overflow | bullet + numbered in bar; overflow = underline, strike | same |
| Overflow menu inside viewport, right-aligned, flipped | 176x74 at right 1071, bottom 765, align right, direction up | 176x74 at right 353, bottom 725, align right, direction up |
| Long menu caps and scrolls | 16 items, 318 client / 520 scroll, max 320px, `overflow-y: auto` | same |
| Keyboard focus visible | solid 2px outline, `:focus-visible` true | same |
| No horizontal overflow | 1440 = 1440 | 390 = 390 |

Screenshots (both viewports unless noted): `builder-*`, `action-bar-overlay-*`
(585), `heading-toolbar-*` and `text-toolbar-*` (593), `long-menu-1440.png` /
`long-menu-390.png` (584), `builder-after-*`.

Self-judge: the five issues are each covered by a product change and a check;
the padding band is gone while the bar overlaps; every block type leaves the
editor on click-away with its content intact; inner widths are identical; the
heading level has one control, in the bar; the overflow stays inside the
viewport and scrolls. The one thing the evidence cannot show is a real
long-press/drag on a touch device - the captures are headless Chromium at phone
width, not a physical phone.

## RAM samples

Free physical memory immediately before each stage (gate 3072 MB):

| Stage | Free MB | Result |
|---|---:|---|
| `npm ci` | 4949 | installed 1205 packages in 13m |
| typecheck (first) | 4291 | pass |
| targeted vitest (first) | 4336 | 59/62, new-test bugs |
| studio + shared-antd vitest | 4914 | 42 files / 416 passed |
| production build (first) | 5164 | pass |
| route budgets (first) | 5718 | 9/9 green |
| evidence attempt 1 | 5704 | harness measurement bugs, no artifact |
| evidence attempt 2 | 5622 | harness measurement bugs, no artifact |
| evidence attempt 3 | 1772 | **below the gate**; harness locator error, no artifact (see Deviations) |
| eslint (final tweak) | 3126 | pass |
| targeted vitest (final) | 3155 | 18 passed + worker flake |
| vitest retry | 3168 | 5 passed |
| typecheck (final) | 3346 | pass |
| production build (final) | 3836 | pass |
| route budgets (final) | 4017 | 9/9 green |
| browser evidence (final) | 4013 | ok, 20/20 checks |
| after teardown | 4027 | idle |
| QA round start | 3137 | idle |
| QA vitest (new arm, first attempt) | 3347 | 1 failed: test bug (raw focus outside act), fixed |
| QA vitest (new arm, after the fix) | 3543 | passed |
| QA vitest (3 affected specs) | 3572 | 58 passed |
| QA vitest (before-fix proof) | 3610 | 1 failed, as expected |
| QA typecheck | 3385 | pass |
| QA eslint | 2483 | **below the gate** (see Deviations); pass |
| QA2 round start | 3138 | idle |
| QA2 vitest iterations | 3183 / 3250 / 3206 | test-side issues fixed (tab order, missing blur) |
| QA2 vitest (spec, after the fix) | 3322 | 19 passed |
| QA2 typecheck (first) | 3177 | exit 2: `window` is not `{width,height}` |
| QA2 eslint | 3304 | pass |
| QA2 typecheck (after the fix) | 3202 | pass |
| QA2 vitest (3 affected specs) | 3170 | 63 passed |

## QA follow-up (B1 blocking, N2, N3)

QA found the heading-level control mouse-only. The first fix is `6e9ec5f065`
(on top of `172761ef40`); the QA follow-up (stronger arm, N2 solved) is the
commit after it. Same branch, no new PR; light lane only (no `npm ci`, no
production build, no browser stack).

### B1 - the level control is keyboard reachable

Root cause: `HeadingEditor` registered the bar from an `editing` state set by
`onFocus`/`onBlur` on the block wrapper, and the effect's cleanup called
`register(null)`. The bar is `createPortal(bar, document.body)`, so its buttons
are not descendants of the wrapper: tabbing onto one blurred the field, the
cleanup unregistered the bar, and the button unmounted mid-interaction. Mouse
worked only because `mousedown` is `preventDefault`ed. Since the in-block select
is gone and the Style menu only holds tones, a keyboard author could create H2
but never change it.

Fix (`features/studio/editors/textEditors.tsx`), the RichTextEditor pattern:
the registration lives for the whole focus session. Each focus starts a session
(the input's `onFocus`), the effect re-registers when the level or labels
change, and there is deliberately no cleanup on blur or level change - the bar
dismisses itself through its own pointer/focus/Escape rules
(`FloatingFormatBar.tsx`). One unmount-only effect clears the registration when
the editor leaves the canvas.

Reaching the bar from the field: Tab in the heading field is handled by the
editor (the WAI-ARIA toolbar pattern) and moves focus to the toolbar's first
button, because the bar is portalled to the body and its DOM position is not
next to the field. `userEvent.tab()` cannot be used for this: it computes its
own next element and does not follow the product's Tab handling in jsdom, so
the arm dispatches the real key and then asserts where focus went.

New arm: `keeps the heading level controls mounted when Tab moves focus onto
them` (`tests/studio/floating-format-bar.spec.tsx`) really focuses the field,
edits its text, presses Tab, asserts H2 has focus, the bar and the block action
bar are still in the document and H2 still reports `aria-pressed`, then clicks
H3 and asserts the two commits in order: the field's text first (the blur
commit), the level second. A second arm,
`keeps the level button when the field blurs towards it`, does the explicit
`fireEvent.blur(field, { relatedTarget: h4 })` and clicks H4. Both were
verified failing before the fix (the focus/`toBeInTheDocument` assertions on
the vanished button) and passing after.

### N2 - block action bar stays while a heading is edited (solved)

The block-controls bar is now placed under the edited field
(`place(rect, viewport, below)` in `FloatingFormatBar.tsx`, flipping above only
when the bottom of the viewport is too close), and `BlockBarSlot` hides the
generic block actions only for a text format target (the rich-text bar, which
really does sit over the action bar's top-right slot). While a heading level is
edited, drag/duplicate/delete stay visible and reachable, so the keyboard fix
does not widen the window in which they are missing - it removes it for
headings. Placement is pinned by four unit tests (`format bar placement`).

### N3 - one Escape dismisses once

The bar's Escape handler now claims the key (`preventDefault`) after closing,
so the canvas handler behind it (which already skips when a popup is open) does
not also deselect the block. An open dropdown or the link dialog keeps the
first Escape. The existing action-bar test now also asserts the key is claimed
(`fireEvent.keyDown` returns false) and that `selectBlock` is not called with
`null`.

### Targeted results (light lane, Node 22.16.0, `--maxWorkers=1`)

| Run | Result |
|---|---|
| `tests/studio/floating-format-bar.spec.tsx` before the fix, keyboard arm only | 1 failed (`toHaveFocus` on the vanished H2) |
| `tests/studio/floating-format-bar.spec.tsx` after the fix | 19 passed |
| `tests/studio/floating-format-bar.spec.tsx` + `canvas.spec.tsx` + `editors.spec.tsx` | 3 files, 63 passed |
| `node ./scripts/typecheck.mjs` | pass (exit 0) |
| `eslint` on the changed files | pass (exit 0) |

No existing assertion was weakened; the additions are the keyboard and
blur-relatedTarget arms, the placement unit tests and the Escape assertions.

## Deviations

1. **Issue numbers.** The public mirror does not carry this batch (see above); the
   implementation follows the CTO brief.
2. **Two production builds.** The first build was green, then the self-review of
   the screenshots showed the active heading level had no visible pressed style;
   one className was added and the final build was made for the recorded
   evidence. Both builds and both budget runs were green.
3. **One evidence attempt below the RAM gate.** Attempt 3 was started at 1772 MB
   free, under the 3072 MB gate, and failed in the harness before writing any
   evidence. The recorded run is the one at 4013 MB. No result from the low-RAM
   attempt is used.
4. **`origin/main` moved** after the branch was cut (three agent commits). No web
   file is touched, so the branch was not rebased; the base recorded here is the
   merge base.
5. **Vitest worker flake.** The final targeted run lost one file to "Timeout
   waiting for worker to respond"; the retry passed. Both logs are in `logs/`.
6. **npm ci** took 13 minutes on this loaded machine; it did not hang, so no
   retry or `npm install` fallback was needed.
7. **QA round:** the eslint run was started with 2483 MB free, below the 3072 MB
   gate, instead of being parked; it completed with exit 0. No other QA-round
   stage ran below the gate.

## Teardown

The evidence script kills only the Next server it started (hidden, exact child
PID) and closes its Chromium. After the run: no listening socket on the evidence
port (only TIME_WAIT), no Chromium/Next process, and the two `node` processes left
on the machine belong to other agents (a hub gateway and a vite dev server), not
to this worker. Tree clean apart from the evidence folder and the committed code.
Final RAM: 4027 MB free.

## PR

- PR: https://github.com/nguyenhoanhson797/my-tutor-os/pull/586
- Code head: `3e50a86f23ee892b308003eba5a0c0af29f3dd75`; the evidence in this
  folder is the next commit (the PR page has the exact head).
- Changed files: 12 code/test files (see the commit stat) plus this evidence
  folder.
- CI on `172761ef40`: fully green, 28 jobs success and 1 skipped
  (release images, tag-only), **Backend meta checks** included. The earlier
  red was the stale `agent/MANIFEST.md` inherited from main; the branch now
  carries the regenerated manifest (kept by the coordinator's decision after the
  initial HOLD, since reverting would only cost another CI pass for a docs-only
  file). This QA-fix commit is the next head; the PR page has the exact SHA.

