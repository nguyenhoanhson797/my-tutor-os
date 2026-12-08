# Design system

The product UI is generated from one token source and assembled from one wrapper
kit. Feature code never owns design values and never imports `antd` directly.

## Token pipeline

```
shared/design/themes/*.theme.json       built-in themes: roles, dark sets, shape, fonts
shared/design/source/theme-format.mjs   closed vocabulary: roles, bounds, font allow-list
shared/design/source/theme-validate.mjs parser, bounds and the contrast gate
shared/design/source/theme-compile.mjs  CSS, antd and Tailwind values per theme
shared/design/source/themes.mjs         loads the built-ins in picker order
shared/design/source/primitives.mjs     ramps, type scale, space, radii, shadows, motion
shared/design/source/generate.mjs       emitters
                │  npm run tokens:build
                ▼
shared/design/generated/tokens.css         :root scales + one block per theme
shared/design/generated/tokens.ts          THEMES, ThemeId, ROLES, LAYOUT
shared/design/generated/antd-themes.ts     ThemeConfig per theme
shared/design/generated/tailwind-theme.cjs Tailwind extend values
shared/design/generated/tokens.json        machine-readable contract
```

- `npm run tokens:check` fails when a generated file is stale. Never edit
  `shared/design/generated/**`; change the source and rebuild.
- Primitives are theme-independent (`--text-*`, `--space-*`, `--radius-*`,
  `--layout-*`). Colour roles (`canvas`, `surface`, `text`, `text-muted`,
  `border`, `brand`, `brand-text`, `brand-soft`, `ink`, `success`, `warning`,
  `danger`, `info`, `focus-ring`, ...; the full list is `SEMANTIC_ROLES` in
  `theme-format.mjs`) are defined per theme and per colour mode.
- A themed CSS variable holds a complete colour, so Tailwind colour utilities
  work through `color-mix` (see `tailwind.config.js`). Use the generated
  utilities, for example `bg-card`, `text-muted-foreground`, `border-border`,
  `bg-brand`, `text-brand-text`, `text-success`, `rounded-card`,
  `rounded-control`, `shadow-card`. The Themes section lists them all.
- Layout dimensions come from `layout` and are available as named utilities
  (`h-topbar-height`, `max-w-studio-canvas-width`, `h-subnav-height`) or as
  CSS variables in composed expressions
  (`h-[var(--layout-topbar-height)]`). Use the named utility when the value is
  the whole width or height.
- Fixed component widths and heights come from `dimensions`, and fixed square
  sizes from `sizes`: `w-modal-md`, `max-w-content-feature`, `w-field`,
  `max-h-settings-scroll`, `size-avatar-lg`, `size-icon-sm`,
  `w-switch-sm-track`, `gap-heatmap`. Sub-control spacing and line lengths come
  from `micro` (`pl-icon-indent`, `leading-control`, `border-decor`,
  `backdrop-blur-soft`).
- Do not add raw hex colours, raw radius or shadow values, arbitrary fixed
  lengths such as `w-[320px]`, `gap-[3px]` or `max-h-[calc(100dvh-15rem)]`,
  arbitrary `text-[NNpx]` sizes, or `dark:` utilities. Dark values are token
  sets (`[data-mode="dark"]`), not `dark:` utilities. The rules and their checks
  are in the Themes section.

## Themes

Four built-in themes, in picker order (`THEME_PICKER_ORDER` in
`shared/design/source/themes.mjs`):

| Id | Label | Notes |
|---|---|---|
| `pop` | Pop | The default (fresh visitors, new accounts, unknown or legacy values). Pink brand with light-yellow secondary surfaces on a white canvas, hard ink edges and shadows. |
| `mytutor` | MyTutorOS | The original product palette. A stored `mytutor` stays MyTutorOS. |
| `friendly` | Friendly | Soft indigo and cream, rounded corners, gentle shadows. |
| `mytutor-contrast` | High contrast | Maximum contrast for low-vision learners. |

The legacy ids `light`, `dark`, `glass` and `snow` are not themes. The frontend
(`normalizeTheme` in `shared/design/theme.ts`) resolves them to `pop`; the backend still
accepts them so old settings rows load.

### Theme JSON

A theme is one file, `shared/design/themes/<id>.theme.json`, with
`"schemaVersion": 1`. Unknown keys are rejected at every level.
`shared/design/schema/theme.schema.json` documents the format; the validator
(`validateTheme`) is authoritative.

- `id`: 2 to 32 characters, `a-z`, `0-9` or hyphen, starting with a letter.
  Built-in ids are reserved for runtime themes. So are the names every plain
  object inherits (`constructor`, `toString`, `valueOf`, `hasOwnProperty`,
  `__proto__`, `prototype` and the other `Object.prototype` names), which the
  validator rejects with a specific message. `label`: 1 to 40 characters.
  `description`: at most 200.
- `extends`: a built-in id. Omitted fields inherit from it. Without `extends`
  the theme is a root theme and must spell out `roles`, `gradients`, `fonts` and
  `shape`, and a full `dark` set when it has one.
- `roles`: the colour roles in `SEMANTIC_ROLES` (`shared/design/source/theme-format.mjs`).
  Each value is `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()` or `oklch()`.
  Named colours, `url()`, `var()` and escapes are rejected.
- `gradients`: `hero` and `brand`, each `{ "angle": 0-360, "stops": [2 to 4 of
  { "color", "at": 0-100 }] }`.
- `dark`: `{ "roles", "gradients" }` for the dark set, or `null` for a
  light-only theme. Omitting `dark` inherits the base theme's dark set.
- `fonts`: `display`, `body` and `reading`, each from the allow-list `Inter`,
  `Lora`, `Bricolage Grotesque`, `Nunito Sans`, `Lexend`, `Nunito`.
- `shape`:
  - `radius`: `chip`, `control`, `card`, `panel`, each 0 to 32 px.
  - `border`: `control` `{ width 0-4, role, filledRole? }` and `panel`
    `{ width 0-4, role }`. `filledRole` is valid only on `control`.
  - `shadow`: `control`, `controlHover`, `controlActive`, `card`, `raised`,
    `popover`, `filled` (under a solid brand fill, for hand-rolled brand
    controls: Pop's hard control shadow; MyTutorOS, High contrast and Friendly
    keep their own card shadow, so their brand controls do not move). Each is a
    list of up to 4 layers `{ x -16..16, y -32..32,
    blur 0-64, spread -16..16, opacity 0-1 }`, each with exactly one of `role`
    (a colour role) or `color` (a literal colour). An empty list compiles to
    `0 0 #0000`, an invisible shadow, never the keyword `none`: Tailwind composes
    a shadow utility with a ring as one box-shadow list, and a bare `none` in
    that list makes the browser drop the whole declaration, ring included.
  - `radius.nav` is optional (0 to 32 px): the radius of nav items and tabs.
    Absent, it is the control radius. Pop and Friendly use 32, a pill.
  - `controlLift`: 0 to 3 px, the hover and press offset of controls.
  - `pagePattern`: `{ "kind": "none" | "grid" | "dots", "role"?, "opacity"?,
    "size" 8-200 }`. `bg-page-pattern bg-pattern` sizes both axes with the
    same length, so a grid is square on both layers. Pop uses `tealSoft` at 0.21
    opacity: its line is about 7.9 CIE76 delta E from the light canvas, against
    the mockup's 8.05 (0.4 gave 15.1). The dark set uses the same shape, at about
    5.3 delta E.

- `scale` (optional; every key falls back to the stock value, so a theme file
  without it renders exactly as before). Lengths are px; bounds are in
  `SCALE_BOUNDS` (`theme-format.mjs`).
  - `spaceUnit` 3-6 (stock 4): the step behind Tailwind's `p-*`, `m-*`, `gap-*`
    and `space-*` utilities. `p-4` is `calc(var(--space-unit) * 4)`, where
    `--space-unit` is `spaceUnit / 16` rem, so the stock scale is unchanged and
    still follows the browser's text size. Widths, heights and insets are not
    scaled. Ant Design reads it as `sizeUnit`.
  - `control`: `height` 36, `heightSm` 32, `heightLg` 44 (kept in order),
    `paddingX` 12, `iconSize` 16. Utilities `h-control`, `h-control-sm`,
    `h-control-lg`, `w-control` (and `-sm`, `-lg`, for square icon buttons),
    `px-control`, `h-icon`, `w-icon`. Ant Design reads the heights.
  - `pad`: `card` 16, `cardLg` 24, `panel` 20, `page` 24. Utilities `p-card`,
    `p-card-lg`, `p-panel`, `p-page` (and the `px-`, `py-`, `pt-` forms).
  - `gap`: `stack` 12, `section` 24. Utilities `gap-stack`, `gap-section`,
    `space-y-section`, `mt-section`.
  - `dimensions` (shared, theme-independent): fixed component widths and
    heights that must not scale with `spaceUnit`. Each key is a named utility on
    `w-`, `h-`, `min-w-`, `min-h-`, `max-w-`, `max-h-` and `size-`, e.g.
    `w-modal-sm` to `w-modal-xl`, `w-field`/`w-field-narrow`/`w-field-wide`,
    `max-w-content-feature`, `max-w-reading`, `max-h-popover`,
    `max-h-settings-scroll`, `w-block-drawer`, `w-search`,
    `min-w-usage-table`, `min-h-capability-gate`, `h-panel`.
  - `sizes` (shared): square geometry for glyphs, avatar/icon tiles, toggles and
    the usage heatmap. Utilities are `size-icon-*`, `size-avatar-*`,
    `size-switch-knob`, `size-switch-sm-knob`, `size-heatmap-cell`,
    `size-heatmap-legend`; toggle tracks use
    `w-switch-track h-switch-track-height` (or the `-sm` pair) and move with
    `translate-x-switch-on`/`-off`.
  - `micro` (shared): exact sub-control spacing and line lengths:
    `pl-icon-indent`, `ml-icon-indent-tight`, `-left-handle`, `leading-control`,
    `leading-micro`, `border-decor`, `backdrop-blur-subtle` and
    `backdrop-blur-soft`.
  - `type`: `headingWeight` 700, `strongWeight` 600, `labelWeight` 500 (400-900).
    The typography roles read them: `text-display`, `text-heading-1` to
    `text-heading-4`, `text-body`, `text-body-sm`, `text-label`, `text-label-sm`,
    `text-caption`. Each sets size, line height, tracking and weight in one
    class; the sizes come from the shared `--text-*` scale and the weights from
    the theme. Use a role instead of `text-[Npx]` plus `font-*`.
  - Type utilities beyond the roles: every scale step is a var-backed utility
    (`text-sm` reads `--text-sm`, `--text-sm-line`, `--text-sm-tracking`), and
    each has a size-only twin, `text-size-<step>` (`text-size-compact` is 13px,
    the step between `xs` and `sm`). Use the twin where the line height comes
    from a `leading-*` or the parent. Weights are `font-label`, `font-strong`
    and `font-heading`, which read the theme's `labelWeight`, `strongWeight` and
    `headingWeight`. `font-normal` stays the shared 400. `font-medium`,
    `font-semibold`, `font-bold`, `font-extrabold` and `text-[Npx]` are rejected.
  - `cn()` (`shared/ui/styles.ts`) registers these names with tailwind-merge:
    without it `cn("text-size-sm", "text-muted-foreground")` drops the size, as
    the library reads `text-size-sm` as a colour. A new generated spacing,
    radius, shadow, size or weight name must be added there; the test in
    `tests/design/theme-scale.spec.ts` fails until it is.

  Prefer a semantic utility (`p-card`, `gap-section`, `text-heading-2`) over a
  numeric one when the value is a design decision (a card's padding, the space
  between sections); the numeric steps stay for incidental spacing. A theme that
  wants denser or airier spacing changes `scale`, never a component.

A minimal theme that validates (`extends` Pop, so it inherits Pop's shape, fonts,
gradients and dark set):

```json
{
  "schemaVersion": 1,
  "id": "ocean",
  "label": "Ocean",
  "description": "Pop with a blue brand.",
  "extends": "pop",
  "roles": {
    "brand": "#bfdbfe",
    "brandHover": "#93c5fd",
    "brandStrong": "#60a5fa"
  }
}
```

### Validation and contrast gate

`validateTheme` (`shared/design/source/theme-validate.mjs`) is the boundary
between theme JSON and CSS. Colours are parsed, not copied; lengths and opacities
are bounded numbers; shadows, gradients and patterns are structured; fonts come
from the allow-list. Nothing reaches CSS as free text.

As defence in depth, `assertSafeCss` (`shared/design/source/theme-compile.mjs`)
checks every emitted CSS block, case-insensitively, and throws on `url(`,
`@import`, `;}`, `</style`, `expression(`, `javascript:`, `-moz-binding` and
`behavior:`.

After the shape checks, the contrast pairs (`CONTRAST_PAIRS`, 65 in total) run
on the light roles and, when present, on the dark roles:

- 48 pairs need 4.5:1: body, secondary and subtle text on canvas, card and the
  tints; link text; labels on the primary, strong, ink, success, danger, teal
  and violet fills; status and chip text on canvas, card and soft tints; and
  the four gradient pairs below.
- 17 pairs need 3:1: icon-only glyphs on the rose, star and neutral fills; the
  star icon; the focus ring on canvas and on card; the glyph roles `teal`,
  `rose`, `violet` and `star` on canvas, card and the subtle surface.
- 4 gradient pairs need 4.5:1 at every sampled point of a gradient, not only at
  its stops. Each gradient is sampled at every stop and at 9 evenly spaced
  points between the first and last stop, interpolated in sRGB
  (`gradientSamples` and `worstGradientContrast` in
  `shared/design/source/theme-validate.mjs`). The pairs are `heroForeground`,
  `heroMutedForeground` and `heroAccent` on `gradients.hero`, and
  `brandForeground` on `gradients.brand`, in each mode with its own gradients.

A failure names the pair and the ratio, for example
`roles: label on primary button is 2.43:1, needs 4.5:1`, or
`roles: hero title on hero gradient is 3.37:1, needs 4.5:1` (a gradient failure
reports the worst sampled point).

**Text on the hero gradient uses the hero roles.** `heroForeground` (title, meta
values, star), `heroMutedForeground` (subtitle, meta labels) and `heroAccent`
(eyebrow) are the text colours for `bg-gradient-hero` surfaces. The utilities are
`text-hero-foreground`, `text-hero-muted-foreground` and `text-hero-accent`. The
two users today are the Discover hero (`features/market/FeaturedCarousel.tsx`) and
the marketplace header inside the same surface. Do not put
`text`, `text-muted` or `brand-text` on the hero: those roles are gated on canvas
and card, not on the gradient. Text on `bg-gradient-brand` uses `text-brand-foreground`.
MyTutorOS and High contrast keep the hero roles equal to their text, textMuted and
brandText, so their hero copy renders as before. Friendly light has a darker hero
end stop (`#a34a9e`) and light hero copy so that all three roles pass.

**Glyph roles are not text roles.** `teal`, `rose`, `violet` and `star` are icon
colours: they draw aria-hidden glyphs and never carry text. Their 3:1 pairs keep
a glyph visible on the page, a card and the subtle surface. Do not set text in a
glyph role. Text on a tint uses the `*-soft-foreground` role on that tint, or a
role with a 4.5:1 pair.

**Known text-on-tint combinations that are not gated.** These are measured
ratios below 4.5:1 on the light roles. They are not gated, because the palettes
pass the gates above and are not changed here. Do not use these pairs for text:

- Pop light: teal on canvas 4.45, teal on brand-soft 3.85, teal on surface-muted
  3.96; rose on canvas 4.32, rose on card 4.39, rose on brand-soft 3.74.
- Friendly light: teal on canvas 4.32, teal on brand-soft 3.35, teal on
  surface-muted 3.94; rose on canvas 3.41, rose on card 3.56, rose on brand-soft
  2.64; text-subtle on subtle surface 4.24, on muted surface 4.24, on brand-soft
  3.60; brand text on brand-soft 3.84.
- Pop and Friendly dark, MyTutorOS and High contrast (light and dark): every
  combination listed above is at or above 4.5:1.
- Friendly light hero gradient: the signed-off `#cc5cc5` end stop puts the hero
  title at 3.56:1, subtitle 3.42:1 and eyebrow 3.19:1 at the lightest sample.
  The 36-48px bold title meets the 3:1 large-text threshold; the small
  subtitle/eyebrow do not meet 4.5:1. This is an explicit owner decision, and
  `theme-validate.mjs` exempts only the Friendly light hero gradient from the
  4.5 gate (all other pairs keep their thresholds).

Further gates live in `tests/design/`: antd dark brand text, links and tabs
(`theme-builtins.spec.ts`), state contrast (`state-contrast.spec.ts`,
`outline-hover-text.spec.ts`), solid fill foregrounds
(`solid-fill-foregrounds.spec.ts`) and the focus ring role
(`focus-ring-role.spec.ts`).

### Generated output

`npm run tokens:build` compiles every built-in and writes
`shared/design/generated/`:

- `tokens.css`: the `:root` scales, one block per theme
  (`:root, :root[data-theme="pop"]`, `:root[data-theme="<id>"][data-mode="dark"]`),
  the shape variables and the legacy aliases (`--background`, `--primary`,
  `--card`, ...).
- `tokens.ts`: `THEMES`, `THEME_IDS`, `DEFAULT_THEME_ID`, `ROLES`, `LAYOUT`.
- `antd-themes.ts`: `ANTD_THEMES[id].light` and `.dark`, the antd `ThemeConfig`.
- `tailwind-theme.cjs`: the Tailwind `extend` values.
- `tokens.json`: the machine-readable contract.

Never edit these by hand. `npm run tokens:check` fails when they are stale, and
`npm run check:fast` runs it.

Antd radii come from `shape`: `control` for inputs, buttons and selects; `card`
for cards and modals; `chip` for tooltips. Button (large), Table and Alert use
the midpoint of `chip` and `card`. Checkbox (4 px) and the pill shapes (Tag,
Avatar) are fixed values.

### Colour modes

- Preference: `light` (the default), `dark`, or `system` ("Match system").
  It is stored in `localStorage` under `mytutoros-color-mode`, next to the theme
  under `mytutoros-theme`. Both are also saved with the account (`ui.theme`,
  `ui.color_mode`) and applied when the settings are applied.
- Precedence: once an account has saved a UI theme (any value other than the
  legacy `snow` default), the backend's `ui.theme` and `ui.color_mode` win on
  settings load and are written back to localStorage as the pre-paint cache.
  Before that first save, the browser's stored values win, so the backend's
  default light cannot clobber a visitor's choice.
- `shared/app/ThemeScript.tsx` runs before paint. It reads both keys, resolves
  `system` from `prefers-color-scheme`, and sets `data-theme` and `data-mode` on
  `<html>` and `style.colorScheme`.
- `ThemeProvider` (`shared/design/ThemeProvider.tsx`) keeps the same attributes
  in sync after load, with no React re-render of feature code.
- A theme without a dark set always resolves to light; the picker disables Dark
  and Match system for it.
- Tailwind's `darkMode` is the selector `[data-mode="dark"]`
  (`tailwind.config.js`). `dark:` utilities are not used.

### Utilities

Use the generated classes. The older names (`bg-primary`, `bg-card`,
`text-foreground`, `border-border`) are aliases of the same roles.

- Radius: `rounded-chip`, `rounded-control`, `rounded-card`, `rounded-panel`.
- Shadow: `shadow-control`, `shadow-control-hover`, `shadow-control-active`,
  `shadow-card`, `shadow-raised`, `shadow-popover`, `shadow-focus`.
- Surfaces: `bg-canvas`, `bg-surface` (`-muted`, `-subtle`, `-raised`,
  `-inverse`), `bg-card`, `bg-muted`, `bg-secondary`, `bg-accent`, `bg-overlay`.
- Text and borders: `text-foreground`, `text-muted-foreground`, `text-brand-text`,
  `border-border` (`-subtle`, `-strong`), `border-control`, `border-panel`.
- Brand: `bg-brand` (`-hover`, `-strong`, `-foreground`, `-soft`,
  `-soft-border`), `text-brand-soft-foreground`, `bg-primary`.
- Status and tints: `bg-success` (`-foreground`, `-surface`), `text-success`,
  the same pattern for `warning`, `info`, `violet`, `teal`, `rose`, `star`, and
  `bg-destructive`, `bg-destructive-surface`, `text-destructive-soft-foreground`.
- Focus and ink: `ring-ring` (the focus ring role), `bg-ink`, `text-ink-foreground`.
- Brand controls that are not kit Buttons (task 12e): `shadow-filled` (the
  shadow under a solid brand fill) and `ring-control-filled` (the filled-edge
  colour, transparent where a theme has none). Use the `filledEdge` recipe from
  `@/shared/ui`, which is `ring-2 ring-inset ring-control-filled`: an inset ring
  keeps the box size, so no theme's layout moves, and it never draws over an
  outer focus ring. Focus on such a control is an outline (`focus-visible:outline`
  in `ring-*` form is avoided on them, since a ring-inset edge would share the
  ring variable with the focus ring). Solid fills take their text from the fill's
  foreground role; a selected tab underline takes `border-brand-text`, not
  `border-primary`.
- Patterns and gradients: `bg-page-pattern`, `bg-gradient-hero`,
  `bg-gradient-brand`.
- Fonts: `font-display`, `font-body`, `font-reading`.

### Rules

- No raw radius (`rounded-lg`, `rounded-[10px]`, px radius in CSS), no raw shadow
  (`shadow-md`, `shadow-[...]`, a literal `box-shadow`), no palette colours
  (`bg-blue-500`), no `white` or `black` colour utilities, no raw hex, rgb,
  hsl or oklch, no arbitrary pixel font size (`text-[13px]`), no arbitrary
  fixed length (`w-[320px]`, `gap-[3px]`, `max-h-[calc(100dvh-15rem)]`), no
  fixed font weight (`font-medium`, `font-semibold`, `font-bold`,
  `font-extrabold`) and no fixed control height (`h-9` on a `rounded-control`
  element) in feature code. A fixed length belongs in `dimensions`, `sizes` or
  `micro`; a fluid expression may use a token variable, e.g.
  `max-w-[calc(100vw-var(--micro-page-inset))]`. CSS keeps its radius, shadow
  and colour checks; fixed lengths in CSS are migrated with the stylesheet that
  owns them.
- Brand is a fill, never text: use `text-brand-text`, or the `*-soft-foreground`
  role on a soft tint. `text-primary`, `text-brand` and `color: var(--primary)`
  are rejected.
- Text and icons on a solid fill use that fill's foreground role
  (`bg-brand` with `text-brand-foreground`, `bg-success` with
  `text-success-foreground`).
- **One button recipe.** `Button` is the only boxed-button component. It renders
  a native `<button>` or `<a>` and compiles `buttonClass`, so its size, edge,
  shadow, hover and focus states are the product recipe and no vendor stylesheet
  can override them on a different route. The compatibility export in
  `@/shared/ui/antd` maps antd `type`/`size` onto that same kit Button, so
  `primary`, `default`, `text` and `link` call sites cannot grow a second set of
  fills or hover colours. Do not add product button variants to
  `antd-overrides.css`; the `.ant-btn` rules there are only for raw antd buttons
  inside antd-owned popups. Settings panels, dialogs, auth and the handoff form
  use the same component; a quiet destructive action uses `danger-soft` (neutral
  at rest, destructive tint on hover) and a destructive text/icon action uses
  `danger-text`, instead of a local destructive recipe.
- Controls that are not antd components (a link styled as a button, a native
  input, select or textarea) take their size, fill and chrome from
  `buttonClass`, `fieldClass` and `iconButtonClass` (`shared/ui/control-class.ts`,
  exported from `@/shared/ui`). They use `h-control*`, the theme's control edge
  width and colour, resting and hover shadow and hover lift (`.mt-btn` and
  `.mt-field` in `shared/ui/control-chrome.css`, the same roles
  `antd-overrides.css` gives antd controls), so a hand-built control looks like
  an antd one in every theme. A secondary control is white at rest and fills
  with the theme's secondary role (Pop: light yellow) on hover. Do not write
  `inline-flex h-9 rounded-control border ...` by hand; the lint rule rejects a
  fixed `h-8` to `h-11` on a `rounded-control` element.
- Focus indicators use the focus ring role (`ring-ring`), not a brand colour.
- antd select focus halo: `--shadow-focus-select` uses the same soft 28 percent
  `--shadow-focus` halo as inputs. A hard ring around a control that already has
  a 2px border reads as a thicker border, so select and input focus look alike.
  The rule reads only the theme's own colours.
- Escape hatch: a line with `design-allow-raw: <one-line reason>` (on the same
  line or the line above) is an allowed raw use. A marker without a reason fails.
- A light/dark logo swap (provider marks) is CSS keyed on `[data-mode="dark"]`:
  the `dt-provider-mark--hide-in-dark`, `--show-in-dark` and `--invert-in-dark`
  rules in `app/globals.css`, not a `dark:` class.
- Enforced by the ESLint rule `design/no-raw-design-classes`
  (`eslint/design-plugin.mjs`, on `app/`, `features/` and `shared/ui` TS and
  TSX), by the `dark:` restriction in `eslint.config.mjs` (string literals and
  template literals, error level), and by the scan test
  `tests/design/no-raw-design-classes.spec.ts` (`app/`, `features/`,
  `features/` and `shared/`, including CSS modules and stylesheets; `shared/ui`
  and `shared/design` are excluded). The patterns are in
  `eslint/raw-design-classes.mjs`.

### Runtime themes and the gallery preview

`registerTheme(json)` (`shared/design/runtime.ts`) validates a theme, compiles it
for light and, when present, dark, and registers it in memory. Its style is one
`<style id="mt-runtime-theme">` element. Runtime themes are not saved: a reload
drops them, and the first-paint script only knows the built-ins.

`/design` (developer only, `noindex`, not linked from product navigation) has a
"Preview theme JSON" box. It registers the pasted theme and shows it in its own
frame. The user's theme and colour mode do not change.

### Adding a built-in theme

1. Write `shared/design/themes/<id>.theme.json` (the example above is a valid
   start). The loader reports a file that is not in step 2.
2. Add the id to `THEME_PICKER_ORDER` in `shared/design/source/themes.mjs`.
3. Backend parity: add the id to `BUILTIN_THEME_IDS` and to the `ThemeId` literal
   in `application/mytutoros/services/settings/interface_settings.py`, and add
   its label and description to `_THEME_CHOICES` in
   `application/mytutoros/services/config/settings_spec.py`. Then run
   `python scripts/export_frontend_contracts.py` (in `application/`) and
   `npm run contracts:generate`.
4. Run `npm run tokens:build`. Update the pinned id lists in
   `tests/design/theme-builtins.spec.ts` and
   `application/tests/api/test_theme_ids_parity.py`.
5. Check the theme on `/design` in both modes, then run `npm run check:fast`.

The id then appears in the Appearance picker, in `useTheme()` and in `/design`.
The first-paint script picks it up from the generated `THEME_IDS`.

### Accessibility and parity summary

- Colour pairs are gated for every theme in both modes (see the contrast gate).
- Controls keep a visible focus ring in both modes. Under
  `prefers-reduced-motion` the control lift is removed.
- Backend parity: `application/tests/api/test_theme_ids_parity.py` keeps the
  backend built-in ids, labels and the frontend files in step.

### Legacy illustration palette

The Discover hero illustration (`features/market/HeroArt.tsx`) reads every
artwork colour from an `--art-*` property on its `.dt-hero-art` element. The
defaults in `app/globals.css` point each property at the theme role that part
has always used, so every theme and every dark mode follows the roles.

The exception is `:root[data-theme="mytutor"]` and
`:root[data-theme="mytutor-contrast"]` in light modes. The override block sets
the pre-theme MyTutorOS illustration values there, so those two themes keep
their original look exactly. Other themes and all dark modes are unaffected.
Changing a role does not change the illustration in these two themes; edit
the override block to change it. The override block is the only place raw
colour values for the illustration live, and each line carries the
`design-allow-raw` reason.

## Component kit

`shared/ui/**` is the only place that imports `antd` or `@ant-design/x`
(enforced by `eslint.config.mjs`). The compatibility bridge
`shared/ui/antd.ts` is frozen: it exists for the upstream/settings migration and
must not gain new importers. New product code imports `@/shared/ui`. Layout:

```
shared/ui/*.tsx            typed wrappers, variants as props
shared/ui/layout.tsx       Stack Inline Grid Surface Text Heading Divider
shared/ui/patterns.tsx     PageHeader SectionHeader CardGrid Rail SettingsSection
shared/ui/registry.ts      ComponentContract metadata (variants, sizes, tokens, a11y)
shared/ui/antd.ts          compatibility exports during the migration
shared/ui/antd-overrides.css  central mapping of antd internals to tokens
```

Rules for a wrapper:

- forward the ref, merge `className` through `cn`, keep the public API typed;
- accept `href` and render a link where a navigation action makes sense;
- own all antd props internally — callers never pass raw antd props;
- add a `COMPONENT_REGISTRY` entry (id, category, version, variants, sizes,
  tokens, a11y) and render it in the gallery;
- no `!important` overrides in feature code; extend `antd-overrides.css` if a
  control needs a new token mapping.

`/design` (`features/design/GalleryPage.tsx`, `app/(product)/design/page.tsx`)
renders the live contract: themes, palette, every button/badge/control variant,
data-display recipes, and the registry table. It is `noindex` and unlinked from
product navigation.

### Plugin direction

`registry.ts` is the contract a future component/theme plugin targets: a plugin
declares themes and variants, the host registers them at build time, and feature
code keeps importing from `@/shared/ui`. Runtime third-party component loading is
explicitly out of scope — executing untrusted UI code is a security decision,
not a design one.

## Shells and navigation

One shell, three destinations: a top bar with **Learn**, **Marketplace** and
**Account**. There is no sidebar in any theme.

- `features/app-shell/AppShell.tsx` — the one product shell: 64 px top bar, a
  44 px section row (Learn only), scrolling `main` (`fullBleed` for course-scoped
  studio panes). It sets `--layout-chrome-height` for pages that fill the
  viewport.
- `features/app-shell/TopNav.tsx` — brand, the Learn and Marketplace tabs, the
  expanding search icon (`TopNavSearch.tsx`) and the Account menu
  (`AccountMenu.tsx`). Tabs use the theme's `nav` radius, control height and
  filled edge, so Pop draws ink-edged pills and MyTutorOS plain ones. Below 640 px
  the labels collapse to icons.
- Learn holds the compiled Learn sections (Today, My Courses, Paths, Progress,
  plus Organization for a managing organization) and, as a **Teaching** group,
  the compiled Create sections (Studio, Paths). Authoring is an edit mode of what
  you teach: `/create/**` keeps its URLs, the course studio draws its own course
  header directly under the top bar, and a course you authored shows **Edit
  course** on its Learn overview.
- Marketplace is the compiled Discover mode. Signed-out visitors browse it with
  Sign in and Create account in place of Account.
- Account holds notifications, Settings, Account and data, workspace switching,
  language, the operator entry (only when compiled) and sign-out.
- `features/app-shell/nav.ts` — the nav model, compiled from
  `GET /api/v1/ui/context` (`navFromContext`): the tabs, Learn's sections, the
  Teaching group and the operator entry. `anonymousNav()` is the signed-out
  variant (Marketplace only). `activeTabFor(pathname)` decides which tab is
  current from the route. There is no client-side role→capability mapping
  anywhere.
- `features/platform/ui-context.ts` — the context store: one fetch, TTL + ETag
  revalidation, fail-closed on error (shell error, never a guessed nav).
- `features/product-shell/StudioShell.tsx` — course-scoped studio chrome inside
  the one shell: back, title, draft state, tabs, save/publish.
- Settings (`app/(settings)`) keeps its own full-screen layout, with its unsaved
  changes guard on "Back to app"; Account → Settings opens it.
- `features/studio/builder/BlockLibrary.tsx` — the builder's block-first left
  column (default); `Structure` keeps the outline one tab away. The AI
  assistant card exists only when `capabilities.agent.available` is true.

Retired: `WorkspaceShell`/`MarketShell`/`MarketFrame`/`StudioListShell`
(top-nav chrome) — market and studio render inside the one shell.

Every shell scrolls its own `main`; `html`/`body` are `overflow: hidden`.

## Working rules for UI changes

1. **Shells own scrolling.** `html`/`body` are `overflow: hidden`. Every page
   lives in the one `AppShell`, whose `main` is `h-dvh` / `overflow-y-auto`.
   Add no second page-level scroll container.
2. **One navigation model, compiled.** The rail renders `railFromContext()`
   from `GET /api/v1/ui/context`, never a hard-coded list or a client-side
   role map. Absent modes are absent, not disabled. Route prefixes per mode
   live in `features/app-shell/nav.ts`.
3. **Real data only.** No invented courses, prices, ratings or counts, and no
   dead controls. Omit what the data lacks, show an honest empty state, and
   hide unsupported actions instead of stubbing them.
4. **Presentational migration only.** Restyling does not change fetch, draft,
   autosave, CSRF, enrollment or DnD behaviour. If a surface needs new
   behaviour, stop at the shell/kit boundary and report it.
5. **Accessibility.** Every control keeps its accessible name, icon-only
   buttons get a label, focus stays visible, and contrast comes from token pairs.

## Checks

```bash
npm run tokens:check        # generated theme and token artifacts match their source
npm run contracts:check     # the generated API contract matches the backend
npm run check:fast          # all of the above, plus node tests and the unit suite
npm run typecheck
npm run lint                # includes antd-import and dark: restrictions
npm run architecture:check  # dependency-cruiser layering
npm run i18n:check          # locale parity + literal-text audit
npm run test:unit
```
