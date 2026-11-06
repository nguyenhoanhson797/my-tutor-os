# Violet rebrand and builder redesign

Date: 2026-11-06. Status: awaiting owner approval. Scope: `application/web`.

## Intent

The owner supplied a purple reference for the course builder and asked for "the exact
same component, layout, color, background". The reference shows a light-lavender left
rail, a single white header, a Block Library with filter tabs, a purple lesson hero,
a light-purple quiz block and a right inspector with an AI tip card. The owner chose
to make purple the whole product's brand, not only the studio.

Why it matters: the product currently reads as blue and white, and the builder is
the creator's main surface. The owner wants one coherent purple identity with the
builder matching the reference closely.

## Goals

1. Every primary action, link, focus ring and active state across the app is violet
   (default primary about `#7c3aed`), including antd components.
2. The global rail is light lavender with a purple logo tile and a purple active pill.
3. The studio builder shows one white header (breadcrumb, undo/redo, Preview, purple
   Publish, notifications bell, avatar), not today's two stacked bars.
4. Block Library: search, filter tabs Basic / Interactive / Media / Advanced, a
   3-column tile grid, group labels CONTENT / INTERACTIVE / MEDIA / ADVANCED, white
   tiles with pale-lavender icon chips and 11px labels.
5. Lesson hero becomes a purple gradient card with a vector illustration, a lesson
   pill and a meta row. A floating move/add/style bar sits on the hovered or
   selected block.
6. Quiz blocks use a light-purple panel with a purple border and a selected-option
   state. Callouts keep the soft-blue info treatment.
7. The inspector reads Block Settings / Style / Advanced, with quiz content, options
   and settings sections, and a purple AI tip card.

## Non-goals

- No change to fetch, draft, autosave, CSRF, enrollment or drag-and-drop behavior.
- No new backend capability. The in-builder AI assistant stays an honest
  "not available yet" state; the tip card does not pretend otherwise.
- No new product content or branding from the reference. The name stays MyTutorOS and
  all text is real data through `t()`.
- Illustrations (cover art, market hero) keep their own palettes.

## Anti-goals (a failure even if it technically works)

- A dead "Check Answer" button. Grading happens on selection server-side, so the
  existing selected/answered states get the reference's look and no new button is added.
- Raw hex values in feature code, or edits to generated files.
- A rebrand that leaves stray blue (links, focus rings, antd buttons).
- Claiming the compare board's 94% match still holds. It was measured against the
  blue mockups and becomes stale; it is marked stale, not re-scored.

## Constraints

- `web/AGENTS.md`: no raw hex or `dark:`; tokens come from `shared/design/source/*.mjs`
  then `npm run tokens:build`; no edits to `shared/design/generated/**`; one import
  surface (`@/shared/ui`); all copy through `t()` in all seven locales; accessible
  names and visible focus; contrast from token pairs (`tokens:check` enforces them).
- The tree is shared with another workstream. Nothing is reset, stashed or committed.
  New evidence goes in `.ui-audit-redesign/` only.
- Authenticated screenshot capture is blocked by the sign-in limiter (422). Anonymous
  `/discover` captures work. Authenticated builder captures run when the budget resets.
- Landmark geometry from the existing contract stays: rail 240, topbar 64, builder
  260 / 760 / 320. The handoff's written description of the reference gives no
  different widths, so that description is the geometry spec. Small width
  adjustments are allowed if the image shows them.
- The reference image is not on disk. Both checkpoints are built from the handoff's
  written description, and exact shades and spacing are confirmed against the image
  once the owner saves it into `.ui-audit-redesign/`. Checkpoint 1 can start without
  it because its token changes are small and one-file reversible.

## Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| Change the `brand` roles to violet in `themes.mjs` and rebuild tokens, then restyle shell and builder components | One source of truth. `--primary`, `--accent` and antd `colorPrimary` all derive from `brand`, so every page flips at once. About 33 files use primary/accent utilities directly. Old blue mockups stop being the color bar. | **Chosen** |
| Studio-only scope via a nested antd `ConfigProvider` and a scoped CSS variable remap | Lowest risk to other pages, but leaves blue on the rest of the app, which the owner ruled out. | Rejected |
| Recolor page by page using the existing `--color-violet` utilities | Leaves stray blue (links, focus rings) and needs an antd patch on every surface. | Rejected |

The owner picked whole-app scope and two checkpoints.

## Design

### Checkpoint 1: tokens, rail and single header

**Tokens** (`shared/design/source/themes.mjs`, then `npm run tokens:build`):
- Default theme: `brand` `#7c3aed`, hover `#6d28d9`, strong `#5b21b6`, `brandSoft`
  `#f5f3ff`, `brandSoftForeground` `#5b21b6`.
- High-contrast theme: `brand` `#5b21b6`, hover `#4c1d95`, strong `#2e1065`,
  `brandSoft` `#ede9fe`, `brandSoftForeground` `#4c1d95`.
- The separate `violet` role stays (flashcards, violet chips) even though it now
  matches `brand`; the roles keep distinct meanings.
- If the quiz panel or hero need a violet border or gradient stop that no role
  provides, add a role (for example `brandSoftBorder`) in the same file instead of
  using a literal.
- The handoff describes the reference's page background as near-white to very pale
  lavender. The canvas role gets a faint lavender tint in both themes (an
  almost-white value such as `#faf9ff`; exact value tuned against the image).
  This role is part of checkpoint 1 because it changes every page's background.
- `info` stays blue, so the Key Takeaway callout keeps its soft-blue look.

**Rail** (`features/app-shell/Sidebar.tsx`, used by the desktop rail and the drawer):
- Background `--color-brand-soft` (light lavender). A purple logo tile with an icon
  replaces the `color-logo.png` image; the name stays "MyTutorOS".
- Nav icons sit in small lavender tiles. The active row is a purple pill with white
  text and icon (per the reference's "Create" pill).
- The workspace group and creator promo are restyled to the same palette.

**Single header on studio routes:**
- `AppShell` already receives `fullBleed` for `/create/<course>/**`. In that mode it
  skips `TopBar` and exposes the account cluster (notifications bell, avatar menu,
  navigation-drawer opener) through a small React context in `features/app-shell`.
- `StudioShell` renders that cluster at the right of its header, next to undo/redo,
  Preview and Publish. The header reads: back, purple book tile, breadcrumb
  (course / module / lesson), tabs, undo/redo, Preview, Save, purple Publish, bell,
  avatar. List pages under `/create` and every non-studio page keep the normal
  `TopBar`.
- Global search is not present on studio routes, as in the reference.
- Below the `lg` breakpoint the studio header keeps a navigation-drawer button at
  its far left (the rail is a drawer there) and the bell and avatar at the right.
  The section tabs wrap to their own row, as they do today. Undo/redo, Preview and
  Save hide at the same breakpoints they hide at now; Publish stays visible.

**Checkpoint 1 exit:** typecheck, eslint on changed files, `tokens:check`,
`architecture:check`, `i18n:parity`, market and learner vitest suites, anonymous
`/discover` capture showing the purple rail and buttons.

### Checkpoint 2: builder surfaces

- `BlockLibrary.tsx`: three-column grid; filter tabs Basic / Interactive / Media /
  Advanced that filter the grid to one section (Basic is today's Content section);
  search applies across the active filter. White tiles, pale-lavender icon chips,
  11px labels. Section labels CONTENT / INTERACTIVE / MEDIA / ADVANCED above groups.
  Drag and click-to-insert behavior is untouched.
- `LessonHero.tsx`: purple gradient card, lesson pill ("Lesson N of M"), title,
  intro paragraph, and a meta row using only data the lesson has (for example
  objective count, block count). A flat-vector illustration at the right, built in
  the style of `HeroArt`. No invented duration or author fields.
- Floating block bar: the existing `BlockToolbar` / `CanvasBlock` controls (move,
  add, style) restyled as a floating bar on the selected block. No new actions.
- Content card and callouts: white card; callout keeps its soft-blue surface.
- Quiz: `shared/blocks/blocks.module.css` and `BlockView.tsx` get the light-purple
  panel, purple border, and selected-option state. The submitted and correct/wrong
  states keep their semantic success/danger colors.
- `InspectorPanel.tsx`: top tabs become Block Settings / Style / Advanced. The
  Properties and AI Assist top tabs go away. Lesson settings still show when no
  block is selected. The quiz block shows content (question), options and settings
  sections using the existing editors. A purple AI tip card replaces the current AI
  Assist card and links to the same "not available yet" state. Purple Publish and
  active-tab styling come from the new tokens.

**Checkpoint 2 exit:** the checkpoint 1 checks plus builder component tests, and
an authenticated `/create/courses/{id}/builder` capture through `capture-builder.mjs`
when the sign-in budget allows. If it does not, the report says so and relies on
anonymous captures and tests only.

## Decided by the owner

- Whole-app purple, not studio-only.
- Two checkpoints.

## My calls (not owner decisions)

- Studio header absorbs the bell and avatar; the global `TopBar` is hidden on
  studio course routes.
- A purple tile with an icon replaces the blue PNG logo in the rail.
- No Check Answer button.
- Old blue mockups no longer set the color bar; the compare board is marked stale.
- Filter tab "Basic" maps to the existing Content section.
- Geometry stays at the existing contract; the handoff's description is the spec.
- Canvas background gets a faint lavender tint (checkpoint 1).
- Mobile studio header behavior as described above.
- Planning starts after approval of this doc; no code changes before that.
- Illustrations keep their palettes.

## Left to the builder

- Exact lavender and border shades once the reference image is available.
- Whether an "All" state exists beside the four filter tabs (the image decides).
- Fonts, shadows and radii that the existing tokens already cover.
- Test updates for components whose class names or structure change.
- New i18n keys and their translations in all seven locales.
