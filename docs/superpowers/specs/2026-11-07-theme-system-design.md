# Theme system: JSON themes with shape and dark mode, Friendly and Pop

Date: 2026-11-07. Status: approved by owner 2026-11-07, with Pop as the default theme.
Scope: `application/web` plus the backend theme allow-lists. Follow-up project, designed separately: focus mode and a calmer layout.

## Intent

Learners should be able to choose a look they like, in light or dark, and later bring their own. Today a MyTutorOS theme is build-time data that only changes colours; fonts, corners, borders and shadows are global, only themes compiled into the app can be shown, and there is no dark mode (the old `dark` theme was retired; stored `dark` values resolve to the default).

The reference is the Lovable mockup: the e-tutor mockup repository (live reference: https://my-tutor-os.lovable.app/). Its themes each own colours **and** shape:

| | Friendly (mockup) | Pop (mockup) |
|---|---|---|
| Fonts | Bricolage Grotesque (display), Nunito Sans (body) | Lexend (display), Nunito (body) |
| Radius | 1rem base | 0.5rem base |
| Control border | 1px soft border | 2px near-black |
| Control shadow | soft blur, deeper on hover | hard 3px offset, 4px on hover, 1px on press, element moves 1px |
| Panels | 1px soft border, no shadow, radius base + 0.25rem | same, light grey border |
| Page background | warm off-white | white with faint cyan 100px grid |
| Colours | indigo primary, cream canvas, butter accent, indigo→pink hero | pale pink primary with black text, lemon secondary, mint accent, lavender→pink hero |

Exact mockup values: `src/styles.css` in the e-tutor mockup repository (`:root` = Friendly, `[data-theme="pop"]` = Pop).

## Goals

1. **A theme is a JSON document** in a versioned, published format. It owns colour roles and shape: fonts, radius roles, border widths and colours, shadows, page pattern.
2. **The app can apply any valid theme JSON at runtime**, not only themes compiled into the build, behind strict validation. This makes custom themes a later UI/storage feature, not a rework.
3. Four built-in themes, each a JSON file in that format, selectable in Settings → Appearance: **Pop** (new default), **MyTutorOS** (look unchanged), **Friendly**, **High contrast** (exists, currently hidden).
4. Every page follows the active theme's shape. Feature code uses only theme-owned radius/shadow names.
5. **Every theme has a light and a dark colour set.** Learners pick a theme and, separately, a mode: **Light / Dark / Match system**. Shape (fonts, corners, border widths, shadow geometry, lift) is shared by both modes; colours, and therefore role-based shadow, border and pattern colours, switch.
6. Feature code uses only role colours, so every page is correct in both modes.
7. Theme and mode persist locally and sync to the backend.

## Non-goals (this project)

- Importing, storing, sharing or editing custom themes (no upload UI, no per-user theme storage). The format, validator and runtime are built so that feature only adds UI and storage.
- Focus mode and layout changes (next project).
- A top-bar theme or mode switcher (switching stays in Settings).
- Automatic dark variants of user-uploaded media, course covers, or the separately chosen code-block syntax theme.
- Changing layout geometry (sidebar 240, topbar 64, rail 320, builder 260/760/320).
- Changing behaviour (fetch, autosave, DnD, enrollment) while restyling: AGENTS.md rule 9.

## Anti-goals (failure even if it works)

- The MyTutorOS theme looks noticeably different afterwards for anyone who selects it.
- A learner who has MyTutorOS stored is switched to Pop without choosing it.
- A theme JSON can inject arbitrary CSS, load remote resources (`url()`, `@import`), or break out of its variable values.
- A theme fails a contrast pair or loses visible focus.
- Values hard-coded in feature code, or edits to `shared/design/generated/**`.
- Pop's motion ignores `prefers-reduced-motion`.
- Any page shows light-only colours (white panels, dark-on-dark text) in dark mode.
- The first frame paints the wrong mode (flash of light before dark).

## Constraints

- `application/web/AGENTS.md` and `DESIGN_SYSTEM.md` apply in full: one import surface, no design values in feature code, generated files only via `npm run tokens:build`, i18n in all seven locales, `/design` gallery shows new primitives, `shared/**` must not import app state.
- `shared/design/source/*.mjs` is dependency-free plain ESM run by Node at build time; the web app has no JSON-schema or validation library today. Code shared between build and runtime stays dependency-free ESM.
- The tree is shared with another workstream: do not commit unless the owner asks; check for their uncommitted edits before touching a file.
- The backend currently rejects unknown theme ids: `mytutoros/api/routers/settings.py:180,203,226` (`Literal["light","dark","glass","snow","mytutor"]`); `lib/theme.ts:appearanceThemeIds()` hides other themes for that reason.

## Approaches considered

Shape reaching pages:
- **A. Make Tailwind's raw radius/shadow scale theme-driven.** No page edits. Not chosen.
- **B. Theme-owned names everywhere (chosen by owner).** Semantic radius/shadow roles in the token pipeline; migrate feature code from raw `rounded-*`/`shadow-*` (about 450 occurrences in 128 files); lint against raw usage. Larger diff and merge risk, but class names state intent and themes stay pure data.
- **C. Hand-written per-theme override stylesheet.** Bypasses the token pipeline. Rejected.

Pluggability:
- **Ready now, custom later (chosen by owner).** JSON format + schema, validator, runtime applier; built-ins become JSON files. No custom-theme UI yet.
- **Format only.** Built-ins as JSON, still build-time only. Not chosen: runtime and safety work would come later anyway.
- **Full custom themes now.** Import UI + per-user backend storage. Not chosen: much bigger first release.

Dark mode:
- **Light/Dark/System inside each theme, in this project (chosen by owner).** One theme file holds both colour sets; mode is a separate preference. Colour migration happens alongside the shape migration, so pages are edited once.
- **Same model, dark as the next project.** Not chosen: pages would be edited twice.
- **Dark as separate themes ("Pop Dark").** Not chosen: eight tiles and no "Match system".

## Design (decided parts)

### 1. Theme JSON format (`schemaVersion: 1`)

Location: built-in themes in `shared/design/themes/<id>.theme.json`; JSON Schema in `shared/design/schema/theme.schema.json` (published contract for future authors and editor autocomplete).

```json
{
  "$schema": "../schema/theme.schema.json",
  "schemaVersion": 1,
  "id": "pop",
  "label": "Pop",
  "description": "Bold outlines, hard shadows and bright colours.",
  "extends": "mytutor",
  "roles": { "canvas": "#fdfdfd", "brand": "#f5b3dc", "brandText": "#a3195b", "ink": "#1f1f1f", "...": "..." },
  "dark": {
    "roles": { "canvas": "#16141a", "surface": "#201d26", "brand": "#f5b3dc", "brandText": "#f7c6e4", "ink": "#f2f2f2", "...": "..." },
    "gradients": { "hero": { "angle": 135, "stops": [{ "color": "#4b3a7a", "at": 0 }, { "color": "#7a2f5c", "at": 100 }] } }
  },
  "fonts": { "display": "Lexend", "body": "Nunito", "reading": "Nunito" },
  "shape": {
    "radius": { "chip": 4, "control": 6, "card": 12, "panel": 16 },
    "border": { "control": { "width": 2, "role": "ink" }, "panel": { "width": 1, "role": "borderSubtle" } },
    "shadow": {
      "control":       [{ "x": 3, "y": 3, "blur": 0, "spread": 0, "role": "ink" }],
      "controlHover":  [{ "x": 4, "y": 4, "blur": 0, "spread": 0, "role": "ink" }],
      "controlActive": [{ "x": 1, "y": 1, "blur": 0, "spread": 0, "role": "ink" }],
      "card": [], "raised": [{ "x": 4, "y": 4, "blur": 0, "spread": 0, "role": "ink" }], "popover": [ "..." ]
    },
    "controlLift": 1,
    "pagePattern": { "kind": "grid", "role": "tealSoft", "opacity": 0.4, "size": 100 },
    "gradients": { "hero": { "angle": 135, "stops": [{ "color": "#b9a6f0", "at": 0 }, { "color": "#f5b3dc", "at": 100 }] } }
  }
}
```

Format rules (enforced by the validator, mirrored in the schema):
- `id`: `^[a-z][a-z0-9-]{1,31}$`. Built-in ids are reserved.
- `extends` (optional): a built-in id. Missing roles/shape keys (and dark roles) are taken from it, so a future custom theme can override only a few values. Built-in themes other than `mytutor` may use it.
- `roles` is the light colour set. `dark` (optional) holds `roles` and `gradients` for dark mode; shape is shared. A theme with no `dark` (after `extends` resolution) is light-only: the mode control shows that dark is not available for it and the theme renders light. All built-ins ship `dark`.
- Shadows, borders and patterns reference role names, so they recolour per mode automatically (e.g. Pop's hard shadow uses `ink`, which is near-black in light and near-white in dark).
- **Colours**: only `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()/rgba()` with numeric args, or `oklch()` with numeric args. Parsed, not pattern-passed.
- **Lengths** are numbers in px with bounds (radius 0–32; border width 0–4; shadow offsets −16..16, blur 0–64, spread −16..16; lift 0–3; pattern size 8–200).
- **Shadows, gradients, patterns are structured objects**, never CSS strings; they reference role names or validated colours. Pattern `kind` is an enum: `none`, `grid`, `dots`.
- **Fonts**: an enum of families the app ships via `next/font`: Inter, Lora, Bricolage Grotesque, Nunito Sans, Lexend, Nunito. Custom themes cannot load fonts.
- Unknown keys are rejected. The output of compilation is CSS custom-property values only; the compiler never emits selectors, `url()`, `@import`, `expression` or `;`/`}` from input.
- **Contrast**: `CONTRAST_PAIRS` (extended with the `brandText` pairs below) must pass in **each mode the theme provides**. Built-in themes failing it fail `tokens:build`; at runtime a failing theme is rejected and the app stays on the current theme.

### 2. Shared pure modules (dependency-free ESM, used by build and runtime)

In `shared/design/source/`:
- `theme-format.mjs`: role list, shape keys, font allow-list, bounds, defaults.
- `theme-validate.mjs`: `validateTheme(json) → { ok, theme, errors[] }` (resolves `extends`, applies bounds and grammar, runs contrast).
- `theme-compile.mjs`: `compileTheme(theme, mode) → { cssVars, antdConfig, colorScheme }` (antd `darkAlgorithm` in dark). The existing generators in `generate.mjs` are refactored to call it, so build output and runtime output come from one function.

`themes.mjs` stops holding role maps; it loads the built-in `*.theme.json` files. `tokens:build` validates and compiles them into `tokens.css` (per built-in: a `:root[data-theme="<id>"]` block for shape + light roles and a `:root[data-theme="<id>"][data-mode="dark"]` block for dark roles), `tokens.ts`, `tokens.json`, `tailwind-theme.cjs` and `antd-themes.ts`.

### 3. Runtime

In `shared/design/`:
- `ThemeRegistry`: built-ins from generated `tokens.ts` plus `registerTheme(json)` for runtime themes (validated + compiled; returns errors). No UI calls `registerTheme` yet except tests and the `/design` gallery's developer preview (below).
- Applying a non-built-in theme writes its compiled variables (both modes) into one `<style id="mt-runtime-theme">` scoped to `:root[data-theme="<id>"]` and `…[data-mode="dark"]`, replacing any previous runtime theme, then sets `data-theme`. Built-ins need no style injection.
- **Mode**: a preference `light | dark | system` (default `light`), owned by `lib/theme.ts` next to the theme (storage key `mytutoros-color-mode`). The resolved mode is written as `<html data-mode="light|dark">` plus `style.colorScheme`. `system` follows `prefers-color-scheme` and reacts to changes while the app is open. A light-only theme always resolves to `light`.
- `ThemeProvider` exposes the active theme's compiled antd config (from `antd-themes.ts` for built-ins, from `compileTheme` for runtime themes), so antd controls follow runtime themes too.
- `ThemeScript` additionally resolves the stored mode (including `system` via `matchMedia`) and sets `data-mode` before paint, so there is no light flash. Otherwise `ThemeScript` and `lib/theme.ts` keep today's behaviour for built-in ids. First-paint for a future custom theme (cached compiled vars) is left to the custom-theme project.
- `/design` gallery shows each theme in both modes, and gets a developer-only "Preview theme JSON" box (paste, validate, show errors, preview, not persisted). It is the manual test surface for the format and is already `noindex` and unlinked.

### 4. Tokens and utilities

New CSS variables, following existing naming: `--font-display`, `--font-body` (existing `--font-sans` points to it), `--font-reading` (existing `--font-serif` points to it), `--radius-chip|control|card|panel`, `--border-width-control|panel`, `--color-border-control|panel`, `--shadow-control|control-hover|control-active|card|raised|popover`, `--control-lift`, `--page-pattern`, `--page-pattern-size`, `--color-brand-text`.

Generated Tailwind utilities: `rounded-chip|control|card|panel`, `shadow-control|card|raised|popover`, `font-display|body|reading`, `border-control`, `border-panel`, `text-brand-text`.

The **MyTutorOS** and **High contrast** JSON files carry today's exact values (Inter/Lora; 16px card, 10px control; current shadows; 1px borders; no pattern; no lift), so their generated CSS is unchanged except the added variables.

### 5. Built-in themes

- **Friendly** and **Pop** light colours come from the mockup, converted to hex; roles the mockup lacks (teal, rose, info, warning, etc.) are chosen to sit with each palette.
- **Dark sets**: MyTutorOS dark keeps the violet brand on deep slate surfaces; High contrast dark is near-white and bright accents on black (WCAG AAA-leaning, like its light set); Friendly dark uses warm deep-indigo surfaces with the indigo/butter accents lifted for contrast; Pop dark uses near-black surfaces, keeps the bright pink/lemon/mint fills, and flips `ink` to near-white so hard shadows and 2px control borders stay visible. The mockup's unused `.dark` block is not used (it is a generic shadcn default).
- **New role `brandText`** for brand-coloured text (links, `text-primary` text, `.prose a`). `brand` stays the fill colour. In MyTutorOS and High contrast `brandText = brand`. In Pop, `brand` is the mockup's pale pink (fill, with black `brandForeground`) and `brandText` is a dark pink that passes 4.5:1. Contrast pairs `brand on surface/canvas` are replaced by `brandText on surface/canvas`; `brandForeground on brand` stays.
- Radii: Friendly chip 8, control 12, card 20, panel 24. Pop chip 4, control 6, card 12, panel 16.
- Borders: Pop controls 2px `ink`; Pop panels 1px `borderSubtle` (light grey, as in the mockup). Pop's general `border` role stays light grey (unlike the mockup's black `--border`), because `globals.css` applies `--border` to every element; near-black appears only through `border-control`.
- Shadows: cards are flat in Friendly and Pop (mockup panels have no shadow). Friendly control/raised/popover shadows are soft (mockup values); Pop's are hard offset in `ink`. Card hover lift is out of scope.
- Fonts load via `next/font/google` in `app/layout.tsx`, `preload: false` for non-default families, so only the active theme's files download.
- Typography: `h1`–`h3`, the shared `Heading`, and `.prose h1–h6` use `font-display`; body `font-body`; `.prose` body `font-reading`. MyTutorOS: display = body = Inter, reading = Lora (unchanged look).
- **Default theme is `pop`** (`DEFAULT_THEME_ID`). The generated default `:root` block therefore carries Pop's values; Pop's fonts (Lexend, Nunito) are preloaded and the other families use `preload: false`.
- Who gets Pop: new visitors, new accounts, and any stored value that is not a current theme id (legacy `snow`/`light`/`dark`/`glass`, and the backend default `snow`). A stored `mytutor` stays MyTutorOS, because today's `initializeTheme()` persists `mytutor` for every visitor and an explicit choice cannot be told apart from the old default.
- Code that reads the default theme's values directly (`ROLES`, `MYTUTOR_TOKENS`, `THEMES[DEFAULT_THEME_ID]`, e.g. charts, thinking orbs, previews) must be checked: anything meant to follow the active theme reads CSS variables or `useTheme()`; anything that must stay MyTutorOS-violet (brand assets) names `mytutor` explicitly.
- The violet logo and brand assets are unchanged.

### 6. Migration of feature code

Replace raw radius/shadow classes by the element's role:

| Element | Radius | Shadow |
|---|---|---|
| badge, tag, kbd, tiny label | `rounded-chip` | none |
| button, input, select, nav item, icon button, small tile | `rounded-control` | `shadow-control` where it has one |
| card, list container, panel, notice | `rounded-card` | `shadow-card` |
| hero, modal, drawer, large shell surface | `rounded-panel` | `shadow-raised` / `shadow-popover` |
| avatar, dot, pill | `rounded-full` (unchanged) | none |

**Colours.** Replace hard-coded colours with role utilities so pages work in both modes: about 290 Tailwind palette classes (`bg-slate-100`, `text-amber-700`…) in 38 files, 37 `bg-white`/`text-black`-style classes in 14 files, and about 150 hex / 18 `rgb()` values in 9 files (mostly illustrations such as `LessonHeroArt`, `HeroArt`, `blockVisuals`). Map by meaning: neutral greys → `surface*`/`text*`/`border*`; white panels → `surface`/`card`; status colours → `success|warning|danger|info` and their `Soft`/`SoftForeground` roles; accent tints → `teal|violet|rose` roles; SVG art fills → `var(--color-…)`. Add a role only if no existing role carries the meaning (via the theme format, all themes, both modes). Vendor code (`vendor/thinking-orbs`) and the code-block syntax themes keep their own colours if screenshots show them readable in both modes; otherwise they are mapped to roles.

When the radius/shadow role is unclear, fall back by size: `rounded`/`rounded-sm` → chip, `rounded-md`/`rounded-lg` → control, `rounded-xl`/`rounded-2xl` → card, `rounded-3xl` → panel; `shadow`/`shadow-sm` → card, `shadow-lg+` → raised/popover. Brand-coloured text (`text-primary` used as text) moves to `text-brand-text`.

The shared kit (`shared/ui/**`, `antd-overrides.css`) applies `border-control`, `shadow-control` and the lift to buttons and inputs, and `border-panel` to `Card`/`Surface`, so Pop reaches antd-backed controls. The app shell canvas gets `--page-pattern`. Lift and shadow transitions are disabled under `prefers-reduced-motion` (shadow stays, movement goes).

After migration an ESLint `no-restricted-syntax` rule at **error** level forbids raw `rounded`, `rounded-(sm|md|lg|xl|2xl|3xl)`, `shadow`, `shadow-(sm|md|lg|xl|2xl)`, Tailwind palette colour classes (`*-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-NNN`) and `*-white`/`*-black` in feature code; `shared/ui/**` is exempt. The existing `dark:` ban stays.

### 7. Picker and backend

- `lib/theme.ts:appearanceThemeIds()` returns all built-in themes: Pop, MyTutorOS, Friendly, High contrast. `normalizeTheme` accepts registered runtime ids too.
- `ThemePreviewCard` previews shape as well as colour (radius, border weight, shadow style, a font sample) from the compiled theme, in the currently resolved mode.
- Appearance gets a **Mode** control (Light / Dark / Match system) under the theme tiles; when the selected theme is light-only, Dark/System are shown as unavailable with a short reason.
- Appearance copy saying MyTutorOS is "the only theme" is replaced (all seven locales).
- Backend: the three `Literal` theme types in `mytutoros/api/routers/settings.py` become a validated string: the built-in ids plus legacy values (`light`, `dark`, `glass`, `snow`) for old rows, rejecting anything else for now. A custom-id pattern is added by the future custom-theme project. `GET /api/settings/themes` (`settings.py:2215`) and `settings_spec.py:_THEME_CHOICES` list the four built-ins; regenerate `contracts/` and update `tests/capabilities/test_setup_capability.py` expectations. Backend default `snow` stays (the frontend maps unknown values to the default, now Pop).
- Backend mode: a new UI setting `color_mode` (`light | dark | system`, default `light`) in the same UI settings models and `interface_settings`, plus an `interface.color_mode` entry in `settings_spec.py` so the setup agent can change it. Old rows without it read as `light`. Regenerate `contracts/`.

### 8. Verification

- `npm run check:fast` and `tokens:check` green; contrast test covers all four built-ins in light and dark.
- Unit tests for the validator and compiler: accepts all built-ins; rejects `url(`, `@import`, `;`, `}`, `expression(`, unknown keys, out-of-range numbers, unknown fonts, bad colours, failing contrast; `extends` resolution; build output equals runtime `compileTheme` output for each built-in.
- Runtime test: register a valid custom theme JSON, apply it in both modes, read computed variables; an invalid one is rejected and the theme does not change; a light-only theme with mode `dark` resolves to light.
- Mode tests: `system` follows a mocked `prefers-color-scheme` and its change event; `ThemeScript` sets `data-mode` before hydration; stored values survive reload; backend round-trip of `color_mode`.
- A scan of the built CSS/TSX confirms no palette, white/black or hex colour remains in feature code (the lint rule enforces it going forward).
- Python tests for settings endpoints with new and legacy ids.
- Screenshots in `.ui-audit-redesign/` for each built-in **in light and dark** at 1440/1024/390 on Learn home, lesson player, Discover, Studio builder and Settings → Appearance; before/after of MyTutorOS in light.
- Tests that assume `mytutor` is the default (`tests/theme-mytutor.test.ts`, `design-token-parity`, appearance and shell specs) are updated to the new default, keeping MyTutorOS-specific assertions keyed to `mytutor`. A test covers: fresh visitor → Pop; stored `mytutor` → MyTutorOS; stored legacy value → Pop.
- Landmark geometry unchanged within 2 px.

## Calls made by the designer (owner may override)

- Default theme is Pop (owner decision). A stored `mytutor` is kept; new and legacy/unknown values get Pop.
- Default mode is **Light**, not Match system; learners opt into Dark or System.
- Dark mode is per theme with shared shape; only colours (and gradients) differ per mode.
- Custom themes may be light-only; built-ins all ship dark.
- Pop dark flips `ink` to near-white so hard shadows and thick borders stay visible.
- Code-block syntax theme stays a separate user choice; it is not switched automatically with the mode.
- Pop keeps the mockup's pale pink as the button fill and gets a darker pink `brandText` for links and brand text. This is the only way to match the mockup and pass contrast.
- Friendly/Pop cards are flat with a border, as in the mockup; no card hover lift.
- Each theme has a reading font for lesson prose; Friendly/Pop use their body font, MyTutorOS keeps Lora.
- Radius values for Friendly/Pop as listed in section 5 (derived from the mockup base); adjustable in JSON.
- No new 3:1 border-contrast rule now: it would change the default theme's inputs. High contrast covers low-vision needs. Possible follow-up.
- Backend default `snow` unchanged (resolves to Pop); `/themes` endpoint and setup capability list the four built-ins.
- Migration may shift a few default-theme corners by 2–4 px (e.g. `rounded-lg` 12px button → `rounded-control` 10px). Accepted as normalisation; before/after screenshots surface it.
- Lint guard at error level.
- Theme JSON uses structured shadows/gradients/patterns and a font allow-list instead of free CSS strings, for safety.
- `extends` is in format v1 so future custom themes can be partial.
- Developer-only JSON preview on `/design` as the manual test surface.

## Left to the builder

- Exact hex values for roles the mockup lacks and for all four dark sets, within contrast rules.
- Per-occurrence colour-role judgement during the colour migration.
- Per-occurrence role judgement during migration, using the table in section 6.
- How to batch the migration to limit conflicts with the other workstream.
- Exact antd token mapping per theme inside `compileTheme`.
- JSON Schema authoring details, as long as validator and schema agree (a test checks the built-ins against both).
