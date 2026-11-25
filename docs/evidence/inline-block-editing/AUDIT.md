# Inline block editing — audit of origin/main before this branch

Head audited: `6537e5e` (origin/main after #117). Every line reference below is
against that commit. The branch was later rebased onto `ac67817`; that commit
does not touch the audited files (`git diff 6537e5e ac67817` is desktop plus
`PreviewTab`/`PreviewOutline`/`StudioCourseShell`), so the references still
resolve.

## Method

- **Code evidence**: `git show origin/main:<path>` for every line reference.
- **DOM notes**: a fixture course created for this item
  (`a96ca309-5e58-40e7-ad76-339e522f3602`, lesson
  `2b05f5c7-3965-4fe4-bad2-ca06994a3da9`, one block of each of the 16 types)
  opened in the owner's already-running web at `http://127.0.0.1:53000`, Brave,
  1440x900, signed in as the same author. Each card was selected in turn and
  the inspector's controls were read from the DOM. Nothing was typed or saved.
  That running build predates #117 (it still shows the permanent text toolbar),
  but its content-editing surfaces are the ones audited here.
- The fixture is named "Inline editing evidence — every block type" and is safe
  to delete.

## What the palette and the registry emit

`features/studio/model.ts` is the one source for both the palette and the block
registry:

- `BLOCK_TYPES` — `model.ts:4-21` lists 16 entries: `heading`, `rich_text`,
  `callout`, `divider`, `quote`, `image`, `file_embed`, `video`, `code`,
  `diagram`, `quiz.single_choice`, `quiz.multiple_choice`, `quiz.true_false`,
  `quiz.fill_blank`, `flashcards`, `reflection`.
- `PALETTE_SECTIONS` — `model.ts:39-59` emits the same 16 through four sections
  (Content: `rich_text`, `heading`, `callout`, `divider`, `quote`;
  Interactive: the four quizzes, `flashcards`, `reflection`; Media: `image`,
  `video`, `file_embed`; Advanced: `code`, `diagram`).
- `createBlock` — `model.ts:114-178` gives each type its editable data shape.
  `video` is created through `createVideoBlock` (`model.ts:180-188`) after the
  URL dialog in `canvas/BlockCanvas.tsx:391-451`, because the registry rejects a
  video without a source.
- The learner renderer for all 16 is `shared/blocks/BlockView.tsx:363-551`.

## Where the content is edited on origin/main

`canvas/CanvasBlock.tsx:317-327` is the whole story on the canvas: the selected
block gets `RichTextBlockEditor` **only when its type is `rich_text`**
(line 323-325). Every other type falls through to the read-only
`BlockView` (line 326). Content for the other 15 types lives in the right
inspector, which mounts `BlockEditor` for the selected block
(`builder/InspectorPanel.tsx:78-92`, specifically line 86), and `BlockEditor`
dispatches to one form editor per type (`editors/BlockEditor.tsx:24-59`).

| Block type | Palette section | Content edited today | Evidence on origin/main | DOM note on the running builder |
| --- | --- | --- | --- | --- |
| `heading` | Content | Inspector | `InspectorPanel.tsx:86` → `BlockEditor.tsx:26-27` → `textEditors.tsx:18-40` ("Heading text", "Heading level") | Card shows the heading text as an `h2`/`h3`; inspector shows `Heading text` (input) and `Heading level` (combobox). |
| `rich_text` | Content | Canvas, inline | `CanvasBlock.tsx:323-325` → `editors/BlockEditor.tsx:62-74` → `RichTextEditor.tsx:38-120` | Card is a BlockNote `[aria-label="Rich text editor"]`; the inspector shows a dashed note pointing at the canvas and no fields. |
| `callout` | Content | Inspector | `InspectorPanel.tsx:86` → `BlockEditor.tsx:30-31` → `textEditors.tsx:45-80` | Card shows the callout; inspector shows `Callout title` (input), `Callout text` (textarea), `Callout style` (select). |
| `divider` | Content | Nowhere (no content) | `BlockEditor.tsx:32-33` → `textEditors.tsx:104-111` (a sentence only) | Card is an `<hr>`; inspector shows only "A divider adds a visual break… no content to edit." |
| `quote` | Content | Inspector | `BlockEditor.tsx:34-35` → `textEditors.tsx:82-102` | Card is the blockquote; inspector shows `Quote text` (textarea) and `Attribution` (input). |
| `image` | Media | Inspector | `BlockEditor.tsx:36-37` → `mediaEditors.tsx:14-60` | Card reads "Image unavailable. <alt> <caption>"; inspector shows `Choose image`, `Upload image`, `Alternative text`, a decorative switch and `Caption`. |
| `file_embed` | Media | Inspector | `BlockEditor.tsx:38-39` → `mediaEditors.tsx:62-97` | Card reads "‹title›: file unavailable."; inspector shows `File title`, `Choose file`, `Upload file`. |
| `video` | Media | Inspector (URL chosen in a dialog first) | `BlockCanvas.tsx:391-451` creates it; `BlockEditor.tsx:40-41` → `mediaEditors.tsx:101-158` edits it | Card reads "Video unavailable…"; inspector shows `Video title`, `Embed URL`, `Use this URL`, `Choose hosted video`, `Upload video`, `Transcript`. |
| `code` | Advanced | Inspector | `BlockEditor.tsx:42-43` → `textEditors.tsx:114-146` | Card is `<pre><code>` plus `Copy code`; inspector shows `Language`, `Code` and `Caption`. |
| `diagram` | Advanced | Inspector | `BlockEditor.tsx:44-45` → `textEditors.tsx:148-176` | Card shows the diagram figure and text alternative; inspector shows `Diagram source` and `Diagram description`. |
| `quiz.single_choice` | Interactive | Inspector | `BlockEditor.tsx:46-47` → `quizEditors.tsx:62-136` | Card shows the question and three options; inspector shows `Question`, one row per option with `Mark option N correct`, `Remove option N`, `Add option`, `Explanation`. |
| `quiz.multiple_choice` | Interactive | Inspector | `BlockEditor.tsx:48-49` → `quizEditors.tsx:138-228` | Same controls as above with checkboxes (`Mark option N correct` toggles a set). |
| `quiz.true_false` | Interactive | Inspector | `BlockEditor.tsx:50-51` → `quizEditors.tsx:230-265` | Card shows True/False choices; inspector shows `Question`, a `Correct answer` radio pair and `Explanation`. |
| `quiz.fill_blank` | Interactive | Inspector | `BlockEditor.tsx:52-53` → `quizEditors.tsx:267-383` | Card shows the sentence and a blank; inspector shows `Question`, `Accepted answer N`, `Add accepted answer`, three tolerance checkboxes and `Explanation`. |
| `flashcards` | Interactive | Inspector | `BlockEditor.tsx:54-55` → `FlashcardsEditor.tsx:11-104` | Card shows the recall card; inspector lists every card with `Front`/`Back`, `Move card N up/down`, `Delete card N` and `Add card`. |
| `reflection` | Interactive | Inspector | `BlockEditor.tsx:56-57` → `textEditors.tsx:178-201` | Card shows the prompt and the private textarea; inspector shows `Reflection prompt` and `Answer placeholder`. |

## Consequences found in the audit

1. **Exactly one type edits on the canvas.** 15 of 16 types send the author to
   the inspector for content, which contradicts the item: the right panel is a
   second editing surface and the block's own card is a picture to look at.
2. **One editing surface is not inline.** #117's rule ("one editing surface per
   block, on the canvas") is only true for rich text.
3. **Every keystroke in the inline surface repaints the lesson.** `CanvasBlock`
   subscribes to the whole studio (`useStudio`), the draft replaces the entire
   content on each op (`draft/applyOps.ts:414-428`, `cloneContent` at line
   250-252), and nothing memoizes the card. A 20-block lesson re-renders 20
   learner views for one character. The 150-block cost test in
   `tests/studio/canvas.spec.tsx` measures mount, not typing, so it never saw
   this.
4. **Presentation controls are mixed in with content.** Heading level, callout
   style, code language and diagram description are content-adjacent and must
   stay with the content; visibility and completion are settings and stay in the
   inspector (`properties/BlockSettings.tsx:12-71`).
