# A2UI in product UI: our catalog, our overrides

**Status:** step 1 merged (#221, `928bb772`); step 2 candidate behind `MYTUTOROS_A2UI`;
step 4's validator merged (see "Server-side validation" below). Source: the A2UI lab (#153),
slice *Generative UI: A2UI 1.0 and the CopilotKit standard catalog*, owner decisions of
2026-11-29. Security: `docs/design/81-a2ui-threat-review.md`.

## What ships today

- `app/lab/generative-ui` renders **one fixed sample**, not model output, through
  CopilotKit's `MarkdownSurfaces`.
- The catalog is `mytutoros/ui@1` — 46 components, 16 functions — exported
  to `docs/contracts/a2ui-standard-catalog.json` by
  `scripts/export-a2ui-catalog.mjs`.
- The lab is compiled out of production unless a build sets `MYTUTOROS_UI_LAB`,
  and the route 404s (`lab-access.ts`). It is off so CopilotKit's icon set does not
  land in a chunk every route pays for (~4 KB on the lesson route).
- Nothing in the agent, the chat path, the lesson thread or the course builder
  understands A2UI.

## Decision

**The library renders the components; we own the catalog and a small override
set.** We do not fork CopilotKit and we do not reimplement 69 components: a
bespoke catalog built from scratch is weeks of work and a second design system in
all but name.

The mechanism already exists in `@copilotkit/react-core` v2:

```tsx
const ui = createGenerativeUI({
  id: "mytutoros/ui@1",
  extends: [standardUI.omit([...])],
  overrides: { Button: { component: OurButton }, ... },
});
```

- `overrides` replaces the React component for a standard name.
- `omit` removes a name we will not draw, so the agent can never ask for it.
- The exported catalog follows the same object, so the file the agent receives
  lists exactly what we render.

### Catalog id

`mytutoros/ui@1`, exported to `docs/contracts/a2ui-standard-catalog.json`. A new
id means a model prompt and a catalog version that move together; the old
`copilotkit/standard@1` file is replaced, not kept alongside.

### Read-only v1

**A2UI v1 is read-only** — the verdict of
[`docs/design/81-a2ui-threat-review.md`](81-a2ui-threat-review.md): a
model-authored surface may display, navigate under the V6 URL policy and flip a
flashcard; it may never collect input, submit a form or open arbitrary HTML.
Interactive controls arrive only through our own components — `QuestionCard`,
quiz cards, `ask_user` — never through a model-authored surface. The 23 names
that could collect, render markup or misrepresent a destination are omitted
below, `Button.href` is limited to a same-origin path, and `Image.url` is an
authorized asset id.

## Coverage

| Set | Names | Who provides |
|---|---|---|
| **Override** — our design system must win | Title, Text, Caption, Label, Button, Card, Modal, Tooltip, Image (asset id only) | Thin adapters over `@/shared/ui` (`Button`, `Card`, `Dialog`, `Tooltip`); `Image` draws the authorized asset proxy |
| **Override** — no kit primitive | Table, Chart, Math, FlashcardFlip, Popover | CopilotKit's component, pinned under our id |
| **Standard** — library renders, our tokens style it | the remaining 32: Box, Column, Row, Grid, GridItem, Flow, FlowItem, Carousel, CarouselItem, Spacer, Divider, Tabs, Bold, Italic, Underline, Strikethrough, Badge, Blockquote, Code, ShimmerText, Link, PulseIndicator, PopoverTrigger, PopoverContent, TableSection, TableRow, TableCell, List, ListItem, Icon, Citation, FollowUp | CopilotKit |
| **Omit** — read-only v1 | Form, TextField, TextArea, Select, CheckBox, Radio, RadioGroup, Slider, SegmentedControl, ChoicePicker, DateTimeInput, HtmlView, Svg, Markdown, Favicon, LinkCard, EntityCard, ImageGrid, Video, AudioPlayer, CarouselMediaItem, Pressable, Map | — |

Rules that still apply: every override imports from `@/shared/ui` only, no raw
design values, and each override is shown at `/design`. `openUrl` cannot be
dropped from the exported function list: `exportA2UICatalog` always writes the
library's 16 built-ins and `omit` filters components only, so the validator
refuses an action that calls it (V11 in doc 81).

## Pop theme consistency

The "pop" look is the app's signature: hard offset shadows and a 50% ink scrim,
not soft elevation. The library exposes only four shadow slots, so the mapping is
explicit and lossy:

| A2UI variable | Our token |
|---|---|
| `--a2ui-shadow-xs` | `--shadow-card` (flat) |
| `--a2ui-shadow-sm` | `--shadow-control` (`3px 3px 0 ink`) |
| `--a2ui-shadow-soft` | `--shadow-raised` (`4px 4px 0 ink`) |
| `--a2ui-shadow-md` | `--shadow-raised` (`4px 4px 0 ink`) |

Colour, border, radius `sm|md|lg|xl`, font and the chart palette live in
`shared/design/a2ui-theme.ts` (`A2UI_THEME`), exported from `@/shared/design`;
the lab and any later mount render with that one object.

**Not themeable, so overridden instead:**

- Shadow: four slots cannot express popover-versus-card. The 8px floating panel
  has no slot.
- Scrim: the library's backdrop is a constant; ours is `--color-overlay`.
- Focus ring: it accepts a colour, not our `0 0 0 3px` mixed ring.
- Motion: it ships its own keyframes; ours is the pop-in the kit already uses.

Hence `Modal → Dialog` and `Tooltip → Tooltip` are kit adapters. `Popover` stays
the library component: its trigger and content read a private context that only
the library's Popover provides, so a kit `OverlayPanel` cannot take its place
under the same names.

**Dark mode is open.** CopilotKit flips its palette under a `.dark` ancestor this
app does not use; it uses `data-theme` / `data-mode`. Our token mapping carries
most values in both modes, but anything the library hard-codes (backdrop, built-in
keyframe shadows) stays light. Proving it is part of acceptance, not an
assumption.

## Work order

1. **Catalog and overrides** (Pixel) — `mytutoros/ui@1`, the override set above,
   the `omit` list, the export script pointed at the new object, `/design`
   entries, and the theme moved out of the lab.
2. **Mount in product surfaces** (Pixel) — render surfaces in chat and the lesson
   thread behind one flag, with a code-block fallback for any name we do not
   render; production stays off until the flag is turned on.
3. **Validation and replay** (Lin + Pixel) — validate operations server-side
   against the shipped catalog, store them with the turn, and redraw them on
   reload. The same problem `ask_user` had: a turn that renders today must render
   after a restart.
4. **Agent emission** (Rune) — a tool that returns A2UI operations restricted to
   the exported catalog, with a prompt rule for when a surface is the right answer
   versus prose or a visualizer, plus evals that fail on an unknown component.

Each step is one candidate commit behind the normal gate. Step 4 is last because a
model that can emit surfaces the UI cannot validate is a regression, not a
feature. Step 2's flag cannot be turned on until the V1–V12 validator and the
P1–P7 persistence rules in doc 81 pass, and a name omitted from the catalog is
never drawn, whatever the stored turn says.

## Acceptance

- The exported catalog equals what the renderer can draw: no overridden name
  missing, no omitted name present.
- No input, form, raw HTML or SVG, arbitrary media, `Pressable` or `Map` is in
  the exported catalog, and an omitted name draws the fallback, never a control.
- A surface survives a page reload with its data intact (home thread and lesson
  thread).
- A side-by-side capture at 1440 and 390, light and dark, of an A2UI popover and
  modal beside the native `OverlayPanel` and `Dialog`: same shadow, radius,
  scrim, focus ring and motion.
- The lesson-route route budget does not regress (the lab's icon-chunk cost is the
  known trap).
- An unknown component renders the fallback, never a blank card, and a test proves
  it.
- Dark mode is a screenshot, not a claim.

## Chat mount (step 2)

**Off by default:** `MYTUTOROS_A2UI` (web, default `false`). `lib/a2ui.ts` reads it with the
same `parseFlag` the lab uses, on the server only; the page passes the resolved boolean to the
client tree. A build with it off has no call site that can mount the renderer, and the
CopilotKit chunk is never requested. `/learn/today` is prerendered, so a production build takes
the flag when it builds (the lesson thread is dynamic and reads it per request); turning it on
in production means a review build with `MYTUTOROS_A2UI=1`.

**Where a reply draws a surface:** the learner home thread (`/learn/today`), the guided lesson
thread and the lesson's tutor dock. Each thread wraps its replies in one surface boundary; all of
its fences are synced together, because the library drops a surface whose messages no longer
write it. Prose stays the exact text the reply carries — the chat has no markdown renderer, and
this step does not become one.

**The fence rules** are the library's own: a column-0 fence of 3+ backticks or tildes whose
first info token is exactly `a2ui`, closed by a run of the same character. `shared/a2ui/chat/fences.ts`
splits a reply into prose and fences, keeps the raw block, and refuses three cases before the
renderer sees them:

- a component name that is not in `mytutoros/ui@1` (including inline child objects and a
  `catalogId` that is not ours), so an omitted name can never be drawn;
- a line that is not one A2UI operation, or has no component name where one is required;
- a `target=<id>` fence: v1 mounts no named target in chat.

A refused fence draws **its own code block** with the raw operations under a translated caption;
it never draws a control, and it is never blank. A complete, catalog-safe fence is drawn by
`MarkdownSurfaces` with `mytutoros/ui@1` and `A2UI_THEME`; the code block is not drawn under it.
A fence whose closing line has not arrived yet stays text, so a streaming reply does not flash a
half surface.

**No agent:** the provider gets a closed-loopback `HttpAgent` and no `runtimeUrl`, the lab's
rule. The product transport still owns the turn; this provider only gives the markdown surface
runtime a manager, so it never reaches a model, `/info` or a socket.

**Dark mode:** the library flips its own palette under a `.dark` ancestor, which this app does
not use (`data-mode` on `<html>`). The boundary adds that class only in dark mode and observes
`data-mode`; every product token still comes from `A2UI_THEME`, so the override set follows the
active theme in both modes.

**Route cost:** flag off adds the fence splitter and the boundary to the chat routes and nothing
else — the renderer is never requested. Flag on loads the CopilotKit renderer as one async chunk
group, and only when a displayed reply carries an `a2ui` fence, so a prose-only thread pays
nothing. First paint is unchanged in both states; the numbers are in the PR.

**Not in this step:** stored replay (step 3, Lin) reads the same text fences, so a reload works
from the stored reply; a validated payload is not persisted yet. Named targets, a page surface,
a course block and visualizers remain out of scope, as below.

## Server-side validation (step 4, first half)

The validator is `mytutoros/platform/agent/a2ui.py`; the tool the model calls is `ui.render`
(`platform/agent/tools/a2ui_tools.py`). It reads `docs/contracts/a2ui-standard-catalog.json` on
every call (cached only while the file is byte-identical), so Pixel's regenerated export is
picked up without a restart and no copy of the catalog lives in code.

**Off by default:** `PLATFORM_AGENT_A2UI_ENABLED` (default `false`, read into
`PlatformSettings.agent_a2ui_enabled`). While it is off the tool is still on the chat
allowlists but `build_agent_tools` never mounts it, so a learner turn is byte-for-byte what it
was. The renderer (Pixel) and stored replay (Lin) land separately; until they do, turning the
flag on offers the tool and draws nothing.

**The validated payload** — the shape a stored turn replays, and what the tool returns:

```json
{
  "version": "1.0",
  "surfaceId": "task-<uuid>-1",
  "catalogId": "<the catalog file's catalogId>",
  "operations": [{ "version": "1.0", "createSurface": { "...": "..." } }],
  "components": [{ "id": "root", "component": "Column", "children": ["title"] }],
  "operationCount": 6,
  "componentCount": 13,
  "byteCount": 4210
}
```

`operations` are the model's operations, in order, with `version` first and every `surfaceId`
set to the server's. `components` is the final state, one entry per id. `byteCount` is the
UTF-8 length of `operations` as JSONL. `catalogId` is read from the file that was checked, never
a literal, so a regenerated export moves the payload with it.

Rejections are a normal failed tool result with a code (`unknown_component`, `unknown_property`,
`invalid_parameter`, `missing_parameter`, `malformed_json`, `unsupported_inline_component`,
`surface_refused`, `url_refused`, `markup`, `collection`, `action_refused`, `out_of_bounds`,
`payload_too_large`, `too_many_operations`, `too_many_components`, `catalog_invalid`,
`catalog_unavailable`, ...) and a message naming the component, property or line. One bad
operation drops the whole surface, and a counter keyed by the code increments with no op text
in it (V12).

**Hard limits:** 24 operations, 80 components per surface, 16 KiB of operations per call, 50
child ids, 10 action args, 200 characters for a `calc`/`series`/`formatString` expression. A
surface bigger than that is a page, and a page belongs in a lesson.

**The threat review's validator rules** (`docs/design/81-a2ui-threat-review.md`):

| Rule | In the validator |
|---|---|
| V5 | `surface_id` is required from the caller and replaces any model-written id; no id, no surface. The validator never mints one. |
| V6 | One URL policy mirroring `safeUrl`: same-origin paths, or `https` to a host in the turn's `source_hosts`, with no userinfo, IP, `localhost`/`.local`/single-label host, or non-443 port. Empty `source_hosts` means no external link. |
| V7 | Every string is scanned: `Text`/`Caption`/`Blockquote` markdown destinations and bare `scheme://` tokens face V6, as does the data model's strings. |
| V8 | A URL property must be a literal string (no binding or call); image and media properties must be a this-turn asset-proxy path with an id in `asset_ids`. |
| V9 | No `<` or `>` in any operation string. |
| V10 | `Form` is refused; `submit`/`mask`/`type`/`autoComplete`/`name` with credential or payment vocabulary is refused; `Button.copy` is refused. |
| V11 | Only `Button.onClick` and `FollowUp.onFollowUp` may carry an action; the action is `ask` / `open_lesson` / `reveal_hint` with ≤10 scalar args, no URLs, and `open_lesson` needs an id in the turn's `lesson_ids`. `openUrl` is refused. |
| V12 | Fail closed, one counter per reason, no op content. |

The turn facts (`surface_id`, `source_hosts`, `asset_ids`, `lesson_ids`) come from the task
context (`build_agent_tools` passes them); until Lin's persistence layer supplies them, an
enabled tool refuses every surface with `surface_refused`, which is the intended dark state.

**Deliberately narrower than the full protocol,** because the shipped catalog does not say and
the budget cannot count it: a `children`/`child` list must name component ids (no inline
component objects), a `DataBinding` is exactly `{"path": "..."}` or `{"@path": "..."}`, and
`deleteSurface` is not accepted. The exported catalog also refers to `common_types.json`, which
is not shipped; the nine definitions that file would hold are implemented in the validator, and
any other name fails closed as `catalog_invalid`.

## Out of scope

- An A2UI **course block**. Lessons take A2UI only through the chat/lesson thread
  path here; a builder block is a separate slice with its own contract change.
- A visualizer or Three.js work of any kind. Visualizers stay the system for
  interactive learning objects; A2UI is for structured UI.
- Replacing the existing chat renderer. A2UI rides in a fenced block on top of it.
