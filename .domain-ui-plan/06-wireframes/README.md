# Wireframes

Status: review · 2026-11-05

## Contents

| File | What it is |
|---|---|
| `index.html` | Gallery index linking the three standalone wireframe pages. Open this to browse. |
| `today.html` | Standalone Today wireframe (P1 Learner, `/learn/today`). |
| `builder.html` | Standalone Builder wireframe (P2 Creator, `/create/courses/:id/builder`). |
| `explore.html` | Standalone Explore wireframe (P4 Catalog, `/discover`). |
| `decision-board.html` | The visual decision board: 11 sections, annotated screens, profile and absence tables. |
| `wireframe.css` | Shared screen styles. Light theme, navy text, pale-blue surfaces, teal/blue actions — the mockups' tone, not product CSS. |
| `pages.css` | Page chrome for the standalone wireframe pages and the gallery. |
| `builder.css` | Builder-only styles: global rail, Block Library, lesson canvas, block settings, purple reference language. |
| `reference.css` | Today- and Explore-only styles: the Builder language generalized — global rail, contextual column, hero canvas, inspector. Purple reference language, scoped to `.r2`. |

## Viewing

- **Browse all screens:** open `index.html`.
- **One screen only:** open `today.html`, `builder.html`, or `explore.html`.
- **Pure wireframe:** uncheck **Annotations** in the page header to hide the yellow state notes.
- **Full architecture:** open `decision-board.html`.

## The three screens

### Today (`/learn/today`)

- **Question:** what do I do now, and where did I leave off?
- **Population:** accepted-plan items dated today + assignments due + resume. Not all recommendations.
- **Action:** start the first plan item; selection survives the jump to the reader.
- **Failure:** no plan → empty state with set goal / explore; agent off → rail absent; no attempts → “No graded evidence yet”.
- **Composition:** global rail · lesson plan canvas with morning hero · agent/recommendation inspector, in the reference's purple language.

### Builder (`/create/courses/:id/builder`)

- **Question:** what must I build, fix, or publish next?
- **Population:** one draft revision + the selected block; the left column is the Block Library, not a permanent outline.
- **Action:** pick a block, edit on the canvas, tune block settings, then validate → preview → publish. Publish is gated, not hidden, for a precondition.
- **Failure:** stale revision → diff/reload; unverified email → remedy; agent off → AI Assistant card and Generate with AI absent; unsupported block type → not in the library.
- **Composition:** global rail · Block Library · lesson canvas · block settings, in the reference's purple language.
- **Only compiled block types appear.** Select Card, Quiz on Video/Image, Audio, and Timeline are absent. “Randomize options” is omitted; feedback is an enum, not a toggle.

### Explore (`/discover`)

- **Question:** is this course worth starting, and can I preview it?
- **Population:** approved listings only.
- **Action:** filter → open → sign in → preview → enroll.
- **Failure:** anonymous → metadata only; no reviews → “No reviews yet”; no results → clear filters.
- **Composition:** global rail · filter column · featured-course canvas with listing cards · collections inspector, in the reference's purple language.

## Annotation convention

Each screen carries four callouts:

- **Question** — the decision the screen improves.
- **Reads** — the compiled endpoints it consumes.
- **Action** — the primary write and its selection behavior.
- **Failure** — the absence or error state, including what is never shown.

A fifth callout, **Mockup corrections**, lists what was removed or relabeled from the reference image.

## What these are not

- Not screenshots of the current UI.
- Not a visual design spec: type, color, and spacing are indicative.
- Not a data contract: counts and names are the sample from `07-tests.md`.
- Not final IA: intents are provisional until the validation plan runs.
