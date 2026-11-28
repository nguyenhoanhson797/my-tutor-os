# Builder route budget: what the 594 KB chunk is (item 56)

Status: analysis only. No code changes ride with this document.

Measured on a production build of `main` at `db839974`: `/create/courses/[courseId]/[tab]` (measured at
`/create/courses/perf-budget/builder`) loads **1190.4 KB** of route-owned JS against a **1180 KB**
budget. The budget is not edited here. This document answers one question: is the 10 KB overage a
code defect, or is the budget describing a route that has since grown a legitimate dependency?

## How the route is measured

`scripts/route_budgets.mjs` starts the built server, loads the route's HTML, collects every
`<script src>` in it, subtracts the framework chunks and the chunks shared by every budgeted route
plus `/signin` (the "root app shell"), and sums the rest by file size. It measures **first paint**:
a chunk that is loaded later by `import()` is not in the number.

## Where the weight is

The route is 14 chunks, 1190.4 KB. One chunk is 594.3 KB of it:

| KB | Chunk | What it is |
|---:|---|---|
| 594.3 | `1374-*.js` | BlockNote editor + ProseMirror + Tiptap |
| 95.7 | `app/(create)/create/courses/[courseId]/[tab]/page-*.js` | the builder page |
| 94.9 | `70e0d97a-*.js` | app shared |
| 94.8 | `8216-*.js` | app shared |
| 88.0 | `54a60aa6-*.js` | app shared |
| 46.7 | `3556-*.js` | app shared |
| 38.9 | `2290-*.js` | app shared |
| 34.5 | `4764-*.js` | app shared |
| 28.0 | `c16f53c3-*.js` | app shared |
| 20.1 | `3618-*.js` | app shared |
| 19.6 | `app/(create)/create/courses/[courseId]/layout-*.js` | studio shell |
| 16.9 | `1957-*.js` | app shared |
| 12.1 | `4118-*.js` | app shared |
| 5.9 | `2140-*.js` | app shared |

Inside `1374`, 64 modules, 593.9 KB. The eight largest account for 507 KB. Identified by the strings
each library leaves in the bundle rather than by filename, since production chunks carry no module
paths:

| KB | Module markers | Family |
|---:|---|---|
| 107.3 | `@blocknote/react`, `@blocknote/core`, emoji | BlockNote editor UI and its emoji picker |
| 98.9 | BlockNote block specs, `prosemirror-inputrules`, `-gapcursor` | BlockNote default block specifications and slash menu |
| 98.6 | BlockNote core, `prosemirror-commands`, `-transform` | BlockNote schema and block commands |
| 68.5 | BlockNote, `prosemirror-history`, `-dropcursor`, code highlighting | BlockNote ProseMirror glue and code-block highlighting |
| 44.6 | `prosemirror-model` | ProseMirror document model |
| 33.0 | (no marker matched) | ProseMirror view/state layer by elimination |
| 30.3 | `prosemirror-transform`, `prosemirror-model` | tables/transform helpers |
| 26.7 | `@tiptap/core`, `@tiptap/pm` | Tiptap, which BlockNote builds on |

The remaining 56 modules are 86.9 KB of small helpers, icons and the editor's own glue.

## What pulls it in

A static import chain, four hops:

1. `app/(create)/create/courses/[courseId]/[tab]/page.tsx` renders the builder.
2. `features/studio/canvas/CanvasBlock.tsx:24` imports `RichTextBlockEditor` from
   `features/studio/editors/BlockEditor`.
3. `features/studio/editors/BlockEditor.tsx:4` imports `RichTextEditor`.
4. `features/studio/editors/RichTextEditor.tsx:4` imports `@blocknote/react` and
   `@blocknote/core/style.css` on line 5.

Nothing about that chain is conditional. Webpack cannot know that `CanvasBlock` renders
`RichTextBlockEditor` only for a selected `rich_text` block:

```tsx
// features/studio/canvas/CanvasBlock.tsx:318
{selected && block.type === "rich_text" && !blocked ? (
  <RichTextBlockEditor block={block} />
) : (
  <BlockView block={block as LearnerBlock} mode="canvas" />
)}
```

So the whole editor ships on first paint of a builder page where the learner may never select a rich
text block, and where every unselected block is rendered by `BlockView` — the learner-facing
renderer, which needs none of BlockNote. `InspectorPanel.tsx` also imports `BlockEditor`, but it
renders it only for non-`rich_text` blocks (`InspectorPanel.tsx:81`), so BlockNote reaches that path
only through the same static import.

## Two worlds, and the evidence for each

### World A — the cost is deferrable (code defect, 3–4 KB of real risk)

The editor is not needed to paint the builder: the canvas paints previews. A dynamic boundary at the
selected-block call site would move `1374` out of the first-paint set:

- Extract `RichTextBlockEditor` into its own module, so `BlockEditor` (used by the inspector for
  other block types) no longer imports BlockNote.
- `CanvasBlock` imports it with `next/dynamic` and a placeholder sized like the block, plus an idle
  prefetch so the chunk is usually warm before the first selection.
- Expected: the route's first paint drops by ~594 KB to roughly 596 KB, and the editor's chunk loads
  when a rich text block is selected. The cost moves from "every builder visit" to "the first rich
  text edit", which is also where the 594 KB is actually useful.

This is a real trade — a first edit pays a ~594 KB download (≈150–180 KB compressed) that is
currently paid by everyone on load. It should be measured, not assumed: the repo already has the
latency harness used for inline editing (`docs/evidence/inline-block-editing/LATENCY.md`), and the
open question is what that first-selection latency is on the local product and over a throttled
connection.

Why it is credible: the same pattern already exists in the product (the lesson player and the agent
home size their own panes and mount surfaces on demand), and nothing in the canvas preview path
needs BlockNote.

### World B — the cost is the surface (wrong budget)

If the product needs the editor warm at first paint — for example because selecting a block is the
first thing a creator does, or because the placeholder is not acceptable — then 1190 KB is the cost
of the builder surface and 1180 KB is a number that predates 594 KB of editor. In that world the fix
is the number, and that decision belongs to the owner, not to this PR chain.

I do not have evidence for World B yet. What I have is that the chunk is one dependency family, not
leaked app code: no route-specific duplication, no accidental import of a second editor, and the
594 KB is BlockNote's own editor plus the ProseMirror/Tiptap layers beneath it.

## Recommendation

Take World A far enough to measure it before asking the owner for anything:

1. Build the dynamic boundary in a scratch branch (not a PR) and measure the route with
   `npm run perf:check` plus the first-selection latency on a real course.
2. If first-paint drops ~594 KB and the first-selection latency is acceptable, that is the PR.
3. If it is not acceptable, bring the number to the owner with the measurement, and let them decide
   between the eager editor and the budget.

Until then the budget stays at 1180 and this route stays red. That is deliberate: a red budget with a
measured explanation is better than a green one that hides a 594 KB page cost.

## What this document does not establish

- Whether BlockNote's optional features (emoji picker, code-block highlighting, tables) are used at
  all. They are inside the same chunk and would be a second, smaller reduction; verifying it means
  tracing which block types the builder actually offers, which is the next step if World A needs more
  headroom than the dynamic boundary gives.
- Any measurement of the dynamic boundary itself. Everything above the dynamic import is measured;
  everything about the result of it is expected, and marked as such.
