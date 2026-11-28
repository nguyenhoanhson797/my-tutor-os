# Inline block editing - evidence

Item 53: every lesson block's content is edited on the canvas, where the content
is shown, and the inspector keeps settings. Based on `ac67817` (#119 preview
outline, #127, #129; originally branched from `6537e5e`, the one studio bar and
floating text bar, and rebased with no content change). Screenshots are for the
owner to approve before merge; PR link and captured head are at the end.

## What changed

- Every block type in the palette now mounts its content editor inside its own
  card when selected. Rich text keeps the BlockNote surface it already had;
  the other 15 types moved out of the inspector.
- The inspector is settings only: `Settings` (visibility, completion) and
  `Style` (tone), plus a line pointing at the canvas. Its block-content editors
  are gone.
- `CanvasBlock` stays the memoised boundary. Cards read selection and the
  commit function from a new stable `StudioActions` context instead of the
  draft object, and the memo comparator ignores the new draft content for
  unedited cards. One keystroke re-renders one card.
- The draft fast path handles a single `update_block` by sharing every
  untouched block and rebuilding only the path to the edited one; undo records
  its inverse the same way. Other callers keep the full `applyOps` contract
  (`tests/studio/applyOps.spec.ts` pins both paths to the same result).
- Applies in dialogs (image/file/video library) still open from the card, so
  choosing an asset did not move back to the inspector.

### Where each type is edited now

| Type | On the canvas | Inspector |
| --- | --- | --- |
| `heading` | text at its own scale, heading level | settings, tone |
| `rich_text` | BlockNote surface (unchanged), format bar on selection | settings, tone |
| `callout` | title, text, callout style, inside the callout | settings, tone |
| `divider` | the rule plus a note that it has no content | settings, tone |
| `quote` | quote text, attribution | settings, tone |
| `image` | [Describe the image], caption, library/upload | settings, tone |
| `file_embed` | file title, choose/upload | settings, tone |
| `video` | video title, embed URL + "Use this URL", library/upload, transcript | settings, tone |
| `code` | language, caption, code | settings, tone |
| `diagram` | Mermaid source, description; unsafe directives block the commit | settings, tone |
| `quiz.single_choice` | question, one row per option with correct/remove, add option, explanation | settings, tone |
| `quiz.multiple_choice` | same rows with checkboxes | settings, tone |
| `quiz.true_false` | question, true/false answer, explanation | settings, tone |
| `quiz.fill_blank` | question, accepted answers, tolerances, explanation | settings, tone |
| `flashcards` | every card's front/back, reorder, delete, add | settings, tone |
| `reflection` | prompt, answer placeholder | settings, tone |

Edits commit on blur (or Enter in a single-line field), so a field's own
keystrokes never rewrite the draft; the rich text surface commits per change,
which is the path measured in `LATENCY.md`.

## What is in this folder

- `AUDIT.md` - the pre-change audit of all 16 types with file:line references
  and the DOM seen on the running builder, including video, file_embed and
  divider.
- `LATENCY.md` - the typing-latency method, results and caveats.
- `latency/*.json` - raw input-to-paint samples for each reported burst, plus
  `measure.js`, the probe that produced them. `latency/discarded/` holds three
  bursts from a saturated host (explained in `LATENCY.md`).
- `shots/` - the screenshots below.

## Screenshots

Fixture: course **Inline editing evidence - every block type**
(`a96ca309-5e58-40e7-ad76-339e522f3602`, lesson
`2b05f5c7-3965-4fe4-bad2-ca06994a3da9`), one block of each of the 16 types in
palette order. Signed in as the same author. Nothing on the page is hidden,
cropped or edited.

- **before-\\*-1440.png**: the owner's running local product at
  `http://127.0.0.1:53000`, 1440x900. That build predates #117 (it still shows
  the permanent text toolbar), but its content editing is the state this item
  replaces: select a card, the fields appear in the inspector; the card itself
  shows no editing affordance except for rich text.
- **after-\\*-1440.png** and **after-\\*-390.png**: this branch on a production
  build (`node scripts/build.mjs`, webpack) at `http://127.0.0.1:3411`, same
  API and same fixture, 1440x900 and 390x844, device pixel ratio 1. The owner's
  product on `:53000` was never started, restarted or rebuilt. At 390 the
  document width stays 390 px on every type (no horizontal overflow) and the
  editor fields stay inside the card; the inspector is the existing drawer.

Names map to types: `heading`, `rich_text`, `callout`, `divider`, `quote`,
`image`, `file_embed`, `video`, `code`, `diagram`, `quiz-single`,
`quiz-multiple`, `quiz-true-false`, `quiz-fill-blank`, `flashcards`,
`reflection`.

Each after shot shows the selected card with its content editor and the
inspector on its Settings tab, which is the change: the same selection that
used to put a form in the inspector now puts the form on the card.

## Checks run

From `monolith/application/web` unless noted:

| Command | Result |
| --- | --- |
| `node ./scripts/typecheck.mjs` | pass |
| `node node_modules/vitest/vitest.mjs run tests/studio --pool=threads` | 24 files, 270 tests, pass (re-run after the rebase, which brought #119's preview tests) |
| `eslint` on every touched source and test file | pass (0 problems) |
| `node ./scripts/build-tokens.mjs --check` | design tokens up to date |
| `node ./scripts/i18n_parity.mjs` | OK |
| `node ./scripts/i18n_audit.mjs` | 2342/2342 used keys in all seven locales, strict; exit 0 |
| `node ./scripts/feature-boundaries.mjs` | pass |
| `node ./scripts/file-size.mjs` | pass |
| `depcruise --config .dependency-cruiser.cjs app features context contracts hooks lib shared` | no violations |
| `node ./scripts/build.mjs` | production build succeeds |

The first three rows were re-run on `177339e` after the rebase (they exercise
the changed code). The rest were run on `12d45ac` before it, as the rebase
instruction said not to re-run the full suite or the production build; #119,
#127 and #129 touched desktop code, the preview tab and its outline, so those
checks would still be expected to pass but were not re-run. The earlier
production build and the browser evidence were produced from the same code
(`12d45ac` = `177339e` patch).

New regression test: `tests/studio/inline-editing-renders.spec.tsx` types into a
selected card and asserts that no sibling `CanvasBlock` re-renders and that no
sibling's block object is replaced.

## What was not done

- No merge, and no restart of the owner's local product.
- The 1440 before shots come from the owner's running build (pre-#117) because
  the alternative was a second full build of `6537e5e`; the after shots are at
  this branch's head. The inspector/card difference they show is exactly the
  one under review.
- Diagram editing blocks Mermaid directives, links and HTML at the field, as
  the inspector did; it is a validation rule, not a missing field.
- `video`, `file_embed` and `image` previews still show the same
  "unavailable" states as before, because the canvas is not given an asset map;
  their fields and pickers are on the card now.

## PR

- PR: https://github.com/nguyenhoanhson797/my-tutor-os/pull/133
- Base: `be5d1bc` (`origin/main` after #153 and #169).
- PR head: this evidence commit, on top of `f615f67`. The code under test is
  `f615f67`, the rebased form of `177339e` (the branch patch is byte-identical:
  `git diff be5d1bc..f615f67` reports the same 87 files, 4032 insertions and
  764 deletions as `git diff ac67817..177339e`). Only the seven locale files
  conflicted in that rebase — both sides appended keys at the tail of the same
  JSON object, so both sets were kept. Screenshots, latency and the checks ran
  on `12d45ac`; typecheck, eslint on touched files, `i18n:parity`, `i18n:audit`
  and `tests/studio` (116 tests) were re-run on `f615f67` after this rebase, and
  only this evidence folder changed after that.
- Not merged: the after screenshots in `shots/` are awaiting the owner's
  approval.
