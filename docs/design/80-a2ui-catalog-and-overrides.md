# A2UI in product UI: our catalog, our overrides

**Status:** planned. Source: the A2UI lab (#153), slice *Generative UI: A2UI 1.0
and the CopilotKit standard catalog*, owner decisions of 2026-11-29.

## What ships today

- `app/lab/generative-ui` renders **one fixed sample**, not model output, through
  CopilotKit's `MarkdownSurfaces`.
- The catalog is `copilotkit/standard@1` — 69 components, 16 functions — exported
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

## Coverage

| Set | Names | Who provides |
|---|---|---|
| **Override** — our design system must win | Title, Text, Caption, Label, Button, TextField, TextArea, Select, CheckBox, RadioGroup, Card, Table, Chart, Math, FlashcardFlip, Popover, Modal, Tooltip | Thin adapters over `@/shared/ui` (`Card`, `Button`, `Select`, `NativeSelect`, `Checkbox`, `RadioGroup`, `OverlayPanel`, `Dialog`, `Tooltip`) |
| **Standard** — library renders, our tokens style it | the remaining names: Box, Column, Row, Grid, Tabs, Carousel, Slider, Popover content, List, Video, AudioPlayer, ImageGrid, Citation, EntityCard, Map, … | CopilotKit |
| **Omit** | `Map`; anything we cannot honour with real data | — |

Rules that still apply: every override imports from `@/shared/ui` only, no raw
design values, and each override is shown at `/design`.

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

Colour, border, radius `sm|md|lg|xl`, font and the chart palette already map from
`features/generative-ui-lab/theme.ts`; that mapping moves into the product theme
module rather than staying lab-only.

**Not themeable, so overridden instead:**

- Shadow: four slots cannot express popover-versus-card. The 8px floating panel
  has no slot.
- Scrim: the library's backdrop is a constant; ours is `--color-overlay`.
- Focus ring: it accepts a colour, not our `0 0 0 3px` mixed ring.
- Motion: it ships its own keyframes; ours is the pop-in the kit already uses.

Hence `Popover → OverlayPanel`, `Modal → Dialog`, `Tooltip → Tooltip` are in the
override set; they are the three a learner actually sees.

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
feature.

## Acceptance

- The exported catalog equals what the renderer can draw: no overridden name
  missing, no omitted name present.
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
  "surfaceId": "week-dashboard",
  "catalogId": "copilotkit/standard@1",
  "operations": [{ "version": "1.0", "createSurface": { "...": "..." } }],
  "components": [{ "id": "root", "component": "Column", "children": ["title"] }],
  "operationCount": 6,
  "componentCount": 13,
  "byteCount": 4210
}
```

`operations` are the model's operations, in order, with `version` first. `components` is the
final state, one entry per id. `byteCount` is the UTF-8 length of `operations` as JSONL.
Rejections are a normal failed tool result with a code (`unknown_component`,
`unknown_parameter`, `invalid_parameter`, `missing_parameter`, `malformed_json`,
`unsupported_inline_component`, `payload_too_large`, `too_many_operations`,
`too_many_components`, `catalog_invalid`, `catalog_unavailable`, ...) and a message naming the
component, parameter or line.

**Hard limits:** 24 operations, 80 components per surface, 16 KiB of operations per call. A
surface bigger than that is a page, and a page belongs in a lesson.

**Deliberately narrower than the full protocol,** because the shipped catalog does not say and
the budget cannot count it: a `children`/`child` list must name component ids (no inline
component objects), a `DataBinding` is exactly `{"path": "..."}` or `{"@path": "..."}`, an
`Action` is a function call or `{"event": {"name": ...}}`, and `deleteSurface` is not accepted.
The exported catalog also refers to `common_types.json`, which is not shipped; the nine
definitions that file would hold are implemented in the validator, and any other name fails
closed as `catalog_invalid`.

## Out of scope

- An A2UI **course block**. Lessons take A2UI only through the chat/lesson thread
  path here; a builder block is a separate slice with its own contract change.
- A visualizer or Three.js work of any kind. Visualizers stay the system for
  interactive learning objects; A2UI is for structured UI.
- Replacing the existing chat renderer. A2UI rides in a fenced block on top of it.
