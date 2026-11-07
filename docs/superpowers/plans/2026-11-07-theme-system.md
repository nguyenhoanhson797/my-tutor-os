# Theme System (JSON themes, shape, dark mode, Pop default) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Themes become validated JSON documents that own colour (light + dark) and shape; four built-ins (Pop default, MyTutorOS, Friendly, High contrast) with a Light/Dark/System mode, applied at runtime, with every page using theme-owned names.

**Architecture:** Dependency-free ESM modules (`theme-format`, `theme-validate`, `theme-compile`) are the single path from theme JSON to CSS variables and antd config, used by `tokens:build` for built-ins and by a small runtime registry for future custom themes. `<html data-theme data-mode>` selects generated CSS blocks. Feature code is migrated to semantic radius/shadow/colour utilities and a lint rule keeps it there.

**Tech Stack:** Next.js (repo version, read `node_modules/next/dist/docs/` before touching `app/layout.tsx`), React 19, Tailwind 3 config + generated theme, antd via `@/shared/ui`, node:test + vitest, FastAPI/Pydantic + pytest.

**Spec:** `docs/superpowers/specs/2026-11-07-theme-system-design.md`

All paths below are relative to `application/web/` unless they start with `application/` or `docs/`.

## Global Constraints

- Follow `application/web/AGENTS.md` and `DESIGN_SYSTEM.md`: import UI only from `@/shared/ui`; no raw hex/rgb, arbitrary `text-[NNpx]` or `dark:` in feature code; never hand-edit `shared/design/generated/**` or `contracts/**` generated output; `shared/**` must not import `app/ features/ components/ context/ hooks/ lib/`.
- Every new UI string goes through `t()` and is added to all seven `locales/{en,zh,de,fr,pl,uk,vi}/app.json`; `npm run i18n:check` passes.
- Do **not** commit or push unless the owner asks. The tree is shared with another workstream: before editing a file, `git -C <repo> status --short -- <file>`; if it has edits you did not make, skip it and list it in the task report.
- Do not change fetch, autosave, draft, CSRF, enrollment or DnD behaviour while restyling (rule 9).
- Theme ids: `pop` (default), `mytutor`, `friendly`, `mytutor-contrast`; picker order exactly that. Storage keys: `mytutoros-theme` (existing), `mytutoros-color-mode` (new). Mode values `light | dark | system`, default `light`.
- Stored `mytutor` stays MyTutorOS; fresh visitors, new accounts and unknown/legacy values (`snow`, `light`, `dark`, `glass`) resolve to `pop`.
- MyTutorOS and High contrast light values stay exactly as today (roles, 16px card / 10px control radius, Inter/Lora, current shadows, no pattern, no lift).
- Theme JSON never reaches CSS as free text: colours are parsed, lengths are bounded numbers, shadows/gradients/patterns are structured, fonts come from the allow-list.
- Layout landmarks unchanged within 2 px (sidebar 240, topbar 64, rail 320, builder 260/760/320).
- Heavy jobs one at a time in the foreground; screenshots go to `.ui-audit-redesign/` only (never `.ui-audit/`), capture servers on `:3300`/`:3200`.

## Review Focus

1. **Hostile theme JSON** (`url(`, `@import`, `;`, `}`, CSS escapes like `\75 rl(`, `expression(`, huge numbers, unknown keys, prototype keys like `__proto__`): rejected with a readable error, nothing written to the DOM. Pinned in Task 1.
2. **First paint and reload**: stored `dark` mode or `system` on a dark OS paints dark on the first frame; a fresh visitor paints Pop light; stored `mytutor` stays MyTutorOS. Pinned in Task 5.
3. **OS switches dark/light while the app is open with mode `system`**: the app follows without reload; a light-only runtime theme stays light. Pinned in Task 5.
4. **Staged Appearance changes**: theme and mode changes are staged like today's theme and are discarded by the bar's discard action; Apply persists both to localStorage and backend. Pinned in Task 7.
5. **Keyboard focus in Pop**: a focused control with a 2px near-black border still shows a visible focus ring in light and dark. Pinned by a new contrast pair in Task 3 (`focusRing` on `canvas` and `surface` ≥ 3:1) and a kit test in Task 8.

---

### Task 1: Theme format, validator and compiler (pure ESM)

**Files:**
- Create: `shared/design/source/theme-format.mjs`, `shared/design/source/theme-validate.mjs`, `shared/design/source/theme-compile.mjs`
- Modify: `shared/design/source/themes.mjs` (move `SEMANTIC_ROLES` to `theme-format.mjs`, re-export it)
- Test: `tests/design/theme-validate.spec.ts`, `tests/design/theme-compile.spec.ts` (vitest; confirm `vitest.config.mts` `include` covers `tests/design/**`, extend it if not)

**Interfaces:**
- Produces (`theme-format.mjs`):
  - `THEME_SCHEMA_VERSION = 1`
  - `SEMANTIC_ROLES` (existing map, minus `gradientHero`/`gradientBrand`, plus `brandText: "--color-brand-text"`)
  - `ROLE_NAMES: string[]` (keys of `SEMANTIC_ROLES`)
  - `FONT_FAMILIES: Record<string, string>` = `{ "Inter": "--font-inter", "Lora": "--font-lora", "Bricolage Grotesque": "--font-bricolage", "Nunito Sans": "--font-nunito-sans", "Lexend": "--font-lexend", "Nunito": "--font-nunito" }`
  - `BOUNDS = { radius: [0, 32], borderWidth: [0, 4], shadowOffset: [-16, 16], shadowBlur: [0, 64], shadowSpread: [-16, 16], lift: [0, 3], patternSize: [8, 200], opacity: [0, 1], gradientAngle: [0, 360], stopAt: [0, 100] }`
  - `RADIUS_ROLES = ["chip","control","card","panel"]`, `SHADOW_ROLES = ["control","controlHover","controlActive","card","raised","popover"]`, `PATTERN_KINDS = ["none","grid","dots"]`
- Produces (`theme-validate.mjs`):
  - `parseColor(value: string): { r: number, g: number, b: number, a: number } | null` — accepts only `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(n, n, n)`, `rgba(n, n, n, a)`, `oklch(L C H)` / `oklch(L C H / a)` with numeric args (L may be `%`); anything else → `null`.
  - `contrastRatio(fg: string, bg: string): number` (WCAG; alpha composited over `bg`)
  - `validateTheme(input: unknown, options: { builtins: Record<string, ResolvedTheme>, reservedIds?: string[] }): { ok: true, theme: ResolvedTheme } | { ok: false, errors: string[] }` — resolves `extends` (built-in ids only), rejects unknown keys at every level, enforces bounds, runs `CONTRAST_PAIRS` per provided mode.
  - `ResolvedTheme` (JSDoc typedef, mirrored as a TS type in Task 5): `{ schemaVersion: 1, id, label, description, roles: Record<Role,string>, gradients: { hero: Gradient, brand: Gradient }, dark: { roles: Record<Role,string>, gradients: { hero: Gradient, brand: Gradient } } | null, fonts: { display, body, reading }, shape: { radius: Record<RadiusRole, number>, border: { control: { width, role }, panel: { width, role } }, shadow: Record<ShadowRole, ShadowLayer[]>, controlLift: number, pagePattern: { kind, role?, opacity?, size? } } }`; `ShadowLayer = { x, y, blur, spread, role?: string, color?: string, opacity?: number }` (exactly one of `role`/`color`); `Gradient = { angle: number, stops: { color: string, at: number }[] }` (2–4 stops).
  - `CONTRAST_PAIRS` moves here from `themes.mjs` (re-exported there), with `brand on surface/canvas` replaced by `brandText on surface/canvas` and two new pairs `{ fg: "focusRing", bg: "canvas", min: 3 }`, `{ fg: "focusRing", bg: "surface", min: 3 }`.
- Produces (`theme-compile.mjs`):
  - `formatShadow(layers: ShadowLayer[], resolveColor: (layer) => string): string` — `"none"` for `[]`; per layer `x y blur [spread] color` where 0 prints as `0`, others as `Npx`, spread omitted when 0; layers joined with `", "`. (This reproduces today's `0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)` exactly.)
  - `compileShapeVars(theme: ResolvedTheme): Record<string,string>` — mode-independent vars: `--font-display|--font-body|--font-reading` (`var(<FONT_FAMILIES[name]>), system-ui, sans-serif`; reading uses `serif` fallback when the family is Lora), `--font-sans: var(--font-body)`, `--font-serif: var(--font-reading)`, `--radius-chip|control|card|panel` (px), `--border-width-control|panel` (px), `--color-border-control|panel` (`var(<role var>)`), `--shadow-control|control-hover|control-active|card|raised|popover` (role layers as `var(<role var>)` or `color-mix(in srgb, var(<role var>) <opacity×100>%, transparent)`; literal `color` as given), `--control-lift` (px), `--page-pattern` (`none` | grid: `linear-gradient(C 1px, transparent 1px), linear-gradient(90deg, C 1px, transparent 1px)` | dots: `radial-gradient(C 1px, transparent 1px)`, `C = color-mix(in srgb, var(<role var>) <opacity×100>%, transparent)`), `--page-pattern-size` (px).
  - `compileModeVars(theme: ResolvedTheme, mode: "light"|"dark"): Record<string,string>` — every role var with that mode's value, plus `--gradient-hero`, `--gradient-brand` (`linear-gradient(<angle>deg, <color> <at>%, …)`).
  - `compileAntd(theme: ResolvedTheme, mode: "light"|"dark"): object` — the antd `ThemeConfig` shape `generate.mjs` builds today (token + components), with radii from `shape.radius` (`borderRadius` = control, `borderRadiusLG` = card, `borderRadiusSM` = chip; component radii mapped by role) and shadows resolved to concrete colours for `mode`; `fontFamily: "var(--font-body), system-ui, sans-serif"`; no `algorithm` (added at runtime, Task 5).
  - `compileTheme(theme: ResolvedTheme, mode: "light"|"dark"): { cssVars: Record<string,string>, antdConfig: object, colorScheme: "light"|"dark" }` = shape vars + mode vars + antd.
  - `themeCss(theme: ResolvedTheme, { isDefault: boolean }): string` — block `:root[data-theme="<id>"]` (prefixed with `:root, ` when `isDefault`) containing `color-scheme: light`, shape vars and light mode vars; then, if `dark`, block `:root[data-theme="<id>"][data-mode="dark"]` (prefixed with `:root[data-mode="dark"]:not([data-theme]), ` when `isDefault`) containing `color-scheme: dark` and dark mode vars.

- [ ] **Step 1: Write failing tests** `tests/design/theme-validate.spec.ts`:
  - `parseColor` accepts `#fff`, `#7c3aed`, `#7c3aedcc`, `rgba(15, 23, 42, 0.45)`, `oklch(0.55 0.2 275)`, `oklch(55% 0.2 275 / 0.5)`; returns `null` for `red`, `url(x)`, `#ggg`, `rgb(1,2)`, `oklch(1 2 3); }`, `\\75 rl(a)`, `var(--x)`.
  - `contrastRatio("#000000", "#ffffff")` ≈ 21; `contrastRatio("#7c3aed", "#ffffff") > 4.5`.
  - a minimal valid theme `{ schemaVersion: 1, id: "test-theme", label: "T", description: "d", extends: "mytutor", roles: { brand: "#5b21b6" } }` → `ok: true`, `theme.roles.canvas === builtins.mytutor.roles.canvas`, `theme.roles.brand === "#5b21b6"`.
  - rejected (each asserts `ok === false` and an error naming the path): unknown top-level key `css`; `roles.brand: "url(https://x)"`; `shape.radius.card: 999`; `shape.radius.card: "16px"`; `fonts.body: "Comic Sans MS"`; `id: "Bad Id"`; `id: "pop"` with `reservedIds: ["pop"]`; `extends: "not-a-theme"`; `__proto__` key in `roles`; `schemaVersion: 2`; a shadow layer with both `role` and `color`; `pagePattern.kind: "image"`; a theme whose `text`/`canvas` contrast is 2:1 (error mentions `body text on canvas`); `dark.roles` failing contrast (error mentions `dark`).
- [ ] **Step 2: Write failing tests** `tests/design/theme-compile.spec.ts`:
  - `formatShadow([{x:0,y:1,blur:2,spread:0,color:"rgba(15, 23, 42, 0.06)"},{x:0,y:8,blur:20,spread:-12,color:"rgba(15, 23, 42, 0.18)"}], …)` === `"0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)"`; `formatShadow([])` === `"none"`.
  - `compileShapeVars` for a theme with `pagePattern {kind:"grid", role:"tealSoft", opacity:0.4, size:100}` yields `--page-pattern` starting `linear-gradient(color-mix(in srgb, var(--color-teal-soft) 40%, transparent) 1px` and `--page-pattern-size: 100px`.
  - `themeCss(theme, {isDefault:true})` starts with `:root, :root[data-theme="<id>"] {` and contains a `[data-mode="dark"]` block only when `dark` is set; no output value contains `url(`, `@import`, `;}` or `</style`.
  - `compileTheme(theme, "dark").colorScheme === "dark"`.
- [ ] **Step 3: Run** `npx vitest run tests/design --maxWorkers=2 --testTimeout=30000` → FAIL (modules missing).
- [ ] **Step 4: Implement** the three modules with the signatures above. Plain ESM, no imports outside `shared/design/source`. Validation walks the input with own-property checks (`Object.hasOwn`) and builds a fresh object, never spreading input.
- [ ] **Step 5: Run** the same command → PASS. Run `npm run tokens:check` → still "design tokens are up to date" (nothing consumes the modules yet).

### Task 2: Built-in themes as JSON; build pipeline on the compiler (no visual change)

**Files:**
- Create: `shared/design/themes/mytutor.theme.json`, `shared/design/themes/mytutor-contrast.theme.json`, `shared/design/schema/theme.schema.json`
- Modify: `app/globals.css` (the two border utilities), `app/layout.tsx` (font variable names), `shared/design/source/themes.mjs` (load JSON files; keep `LEGACY_ALIASES` minus `--radius-card`, `--radius-control`, `--shadow-card`, `--shadow-raised` which become theme vars; `DEFAULT_THEME_ID` stays `"mytutor"` in this task), `shared/design/source/generate.mjs`, `shared/design/source/primitives.mjs` (remove `shadows.card|raised|popover`; keep `focus`), `scripts/build-tokens.mjs` (validate built-ins, exit 1 with errors)
- Test: `tests/design-token-parity.test.ts`, `tests/design/theme-builtins.spec.ts`
- Regenerate: `npm run tokens:build`

**Interfaces:**
- Consumes: Task 1 exports.
- Produces: `themes.mjs` exports `themes: ResolvedTheme[]` (picker order), `DEFAULT_THEME_ID`, `SEMANTIC_ROLES`, `CONTRAST_PAIRS`, `LEGACY_ALIASES`, `BUILTIN_THEME_JSON: Record<string, object>` (raw JSON, for the runtime). Generated `tokens.ts` adds `ThemeDefinition.shape`, `ThemeDefinition.fonts`, `ThemeDefinition.hasDark: boolean`, `ThemeDefinition.dark: { roles; cssVars } | null`, and `export const BUILTIN_THEME_SOURCES` (raw JSON per id). `antd-themes.ts` becomes `Record<ThemeId, { light: ThemeConfig; dark: ThemeConfig | null }>`. `tailwind-theme.cjs` adds `borderRadius.{chip,control,card,panel}`, `boxShadow.{control,"control-hover","control-active",card,raised,popover}`, `fontFamily.{display,body,reading}`, `backgroundImage["page-pattern"]`, `backgroundSize.pattern`, `colors["brand-text"]`. `border-control` and `border-panel` are **not** Tailwind keys (a width key and a colour key with the same name would collide); they are two utilities in `app/globals.css` `@layer utilities`: `.border-control { border: var(--border-width-control) solid var(--color-border-control); }`, `.border-panel { border: var(--border-width-panel) solid var(--color-border-panel); }`. `tokens.ts` also exports `FONT_VARS` (= `FONT_FAMILIES`), and `tokens.json` theme records include `dark`.
- `mytutor.theme.json`: today's `mytutorRoles` + `brandText: "#7c3aed"`; gradients from today's strings as structured stops; fonts `Inter/Inter/Lora`; radius `chip 8, control 10, card 16, panel 20`; borders control `{1, borderStrong}`, panel `{1, border}`; shadows `card`/`raised`/`popover` = today's primitive layers as literal `color`s, `control` = `[]` (today's `.ant-btn { box-shadow: none }`), hover/active `[]`; lift 0; pattern none. `mytutor-contrast.theme.json`: same shape, `contrastRoles` + `brandText: "#5b21b6"`. No `dark` yet.

- [ ] **Step 1: Capture baselines before changing anything**: copy current `shared/design/generated/tokens.css`, `antd-themes.ts`, `tokens.json` to `tests/fixtures/design-before/` (fixture files, not generated output), and screenshot Learn home and Settings at 1440 on `:3300` to `.ui-audit-redesign/theme-system/t2-before-*.png`.
- [ ] **Step 2: Write failing tests** `tests/design/theme-builtins.spec.ts`:
  - every `shared/design/themes/*.theme.json` passes `validateTheme` and the JSON Schema (validate with a tiny schema walker in the test or by asserting the schema's `required`/`properties` cover the validator's keys; no new dependency).
  - for `mytutor` and `mytutor-contrast`: every role var value in the new `tokens.css` theme block equals the fixture's value; `--radius-card` resolves to `16px`, `--radius-control` to `10px`, `--shadow-card` equals the fixture's `--shadow-card` string; `ANTD_THEMES.<id>.light` deep-equals the fixture's `ANTD_THEMES.<id>` except `token.fontFamily` (now `var(--font-body)…`).
  - In `tests/design-token-parity.test.ts`: replace `"legacy aliases exist"` entries `--radius-card`, `--radius-control`, `--shadow-card`, `--shadow-raised` with an assertion that each theme block defines them; replace the `"radii and type scale"` radius asserts with `THEMES.mytutor.shape.radius` `{chip:8, control:10, card:16, panel:20}`; `"the brand is violet in both themes"` keeps passing.
- [ ] **Step 3: Run** `npx vitest run tests/design --maxWorkers=2` and `npm run test:node` → FAIL.
- [ ] **Step 4: Implement**: JSON files + schema; `themes.mjs` reads `../themes/*.theme.json` via `fs` + `import.meta.url` in picker order `["mytutor","mytutor-contrast"]` (extended in Task 4) and validates; `generate.mjs` emits theme blocks via `themeCss`, records via `compileTheme`, antd via `compileAntd` for each mode; Tailwind additions and the two border utilities above. Rename the next/font variables in `app/layout.tsx` now (Inter `variable: "--font-inter"`, Lora `variable: "--font-lora"`) so the theme block's `--font-body: var(--font-inter), …` and `--font-sans: var(--font-body)` resolve; the other families arrive in Task 4.
- [ ] **Step 5: Run** `npm run tokens:build && npm run tokens:check && npm run test:node && npx vitest run tests/design --maxWorkers=2 && npm run typecheck` → all pass.
- [ ] **Step 6: Visual check**: screenshot the same pages as Step 1 to `.ui-audit-redesign/theme-system/t2-after-*.png`; no visible difference.

### Task 3: Dark mode in the pipeline + MyTutorOS and High contrast dark sets

**Files:**
- Modify: `shared/design/themes/mytutor.theme.json`, `shared/design/themes/mytutor-contrast.theme.json` (add `dark`)
- Test: `tests/design-token-parity.test.ts`, `tests/design/theme-builtins.spec.ts`
- Regenerate: `npm run tokens:build`

**Interfaces:**
- Consumes: Task 1 `themeCss`/`compileTheme`, Task 2 generated shapes.
- Produces: `THEMES.<id>.hasDark === true`, `THEMES.<id>.dark.roles`, `ANTD_THEMES.<id>.dark` for both themes; CSS blocks `:root[data-theme="<id>"][data-mode="dark"]`.

- [ ] **Step 1: Write failing tests**: `"every contrast pair passes in every theme"` iterates `light` and (when present) `dark` role sets, message includes `<id>/<mode>`; `"every theme publishes every semantic role"` also checks the dark block; new test `"built-in themes all provide dark"` asserts `hasDark` for every id; new test `"focus ring is visible"` relies on the two new pairs.
- [ ] **Step 2: Run** `npm run test:node` → FAIL.
- [ ] **Step 3: Add dark sets.** MyTutorOS dark: violet brand on deep slate (`canvas` ≈ slate-950, `surface` ≈ slate-900, text slate-50, `brandText` a light violet). High contrast dark: `canvas`/`surface` `#000000`, text `#ffffff`, bright accents, borders light grey. Both pass all pairs (≥ AAA-leaning for contrast where possible). Gradients in dark: deep versions of today's.
- [ ] **Step 4: Run** `npm run tokens:build && npm run tokens:check && npm run test:node` → PASS.

### Task 4: Friendly and Pop; Pop becomes the default; fonts and typography

**Files:**
- Create: `shared/design/themes/pop.theme.json`, `shared/design/themes/friendly.theme.json`
- Modify: `shared/design/source/themes.mjs` (order `["pop","mytutor","friendly","mytutor-contrast"]`, `DEFAULT_THEME_ID = "pop"`), `app/layout.tsx`, `app/globals.css` (typography + reduced motion + `.prose`)
- Test: `tests/design-token-parity.test.ts`, `tests/theme-mytutor.test.ts`, `tests/design/theme-builtins.spec.ts`
- Regenerate: `npm run tokens:build`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: `DEFAULT_THEME_ID === "pop"`, `THEME_IDS === ["pop","mytutor","friendly","mytutor-contrast"]`.
- `pop.theme.json` (values from `C:\Users\LENOVO\Desktop\e-tutor-mockup\src\styles.css` `[data-theme="pop"]`, oklch converted to hex): `brand` = mockup `--primary` pale pink, `brandForeground` near-black, `brandText` dark pink passing 4.5:1 on surface/canvas; `surfaceSubtle` = lemon (mockup `--secondary`), `tealSoft`/accent = mint (mockup `--accent`); `ink` near-black; fonts `Lexend/Nunito/Nunito`; radius `4/6/12/16`; border control `{2, ink}`, panel `{1, borderSubtle}`; shadows control `[{3,3,0,0,ink}]`, controlHover `[{4,4,0,0,ink}]`, controlActive `[{1,1,0,0,ink}]`, card `[]`, raised `[{4,4,0,0,ink}]`, popover `[{6,6,0,0,ink}]`; lift 1; pattern `{grid, role: tealSoft, opacity: 0.4, size: 100}`; hero gradient lavender→pink (mockup `--hero`). Dark: near-black surfaces, bright fills kept, `ink` near-white.
- `friendly.theme.json` (mockup `:root`): indigo `brand`, cream `canvas`, butter accent (`warningSoft`/`brandSoft` as fits), indigo→pink hero; fonts `Bricolage Grotesque/Nunito Sans/Nunito Sans`; radius `8/12/20/24`; border control `{1, border}`, panel `{1, borderSubtle}`; shadows control `[{0,1,2,0,ink,0.1}]`, controlHover `[{0,4,12,0,brand,0.18}]`, controlActive = control, card `[]`, raised/popover soft; lift 0; pattern none. Dark: warm deep-indigo surfaces, lifted accents.

- [ ] **Step 1: Write failing tests**:
  - `tests/design-token-parity.test.ts`: `"the default theme is the generated default"` asserts `DEFAULT_THEME_ID === "pop"`; CSS starts the theme section with `:root, :root[data-theme="pop"]`.
  - `tests/theme-mytutor.test.ts`: stored `mytutor` → `"mytutor"`; stored `snow`/`dark`/`glass`/`neon` → `"pop"`; `getSystemTheme() === "pop"`; registry includes all four ids; `appearanceThemeIds()` still returns only the default (`["pop"]`) until Task 7, because the backend rejects the new ids until Task 6.
  - `tests/design/theme-builtins.spec.ts`: Pop `brandForeground` on `brand` ≥ 4.5; Pop `brandText` on `surface` ≥ 4.5; Pop `shape.border.control.width === 2`; Friendly `shape.radius.card === 20`.
- [ ] **Step 2: Run** `npm run test:node && npx vitest run tests/design --maxWorkers=2` → FAIL.
- [ ] **Step 3: Implement** JSON files and order/default. `app/layout.tsx`: load Inter, Lora, Bricolage Grotesque (600–800), Nunito Sans (400–700), Lexend (300–800), Nunito (400–700) with `subsets: ["latin","vietnamese"]` where available (else `["latin"]`), `display: "swap"`, variables `--font-inter`, `--font-lora`, `--font-bricolage`, `--font-nunito-sans`, `--font-lexend`, `--font-nunito`; `preload: true` only for Lexend and Nunito; all variable classes on `<html>`. `app/globals.css`: `h1, h2, h3 { font-family: var(--font-display) }`; `.prose { @apply font-reading }` (replacing `font-serif`); `.prose h1…h6 { @apply font-display }` (replacing `font-sans`); `.prose a` colour `var(--color-brand-text)`; in the existing `prefers-reduced-motion: reduce` block add `:root { --control-lift: 0px; }`; remove the `.dark .prose mark` rule (dead selector) in favour of a role colour.
- [ ] **Step 4: Run** `npm run tokens:build && npm run tokens:check && npm run test:node && npx vitest run tests/design --maxWorkers=2 && npm run typecheck` → PASS.
- [ ] **Step 5: Audit default-theme readers**: `rg -n "ROLES|MYTUTOR_TOKENS|THEMES\[DEFAULT_THEME_ID\]|mytutorAntdTheme" --glob "!shared/design/generated/**"`; each use that should follow the active theme switches to `useTheme()` or CSS vars; brand-asset uses name `"mytutor"` explicitly. List each decision in the task report.

### Task 5: Runtime — mode preference, runtime registry, first paint, antd

**Files:**
- Create: `shared/design/runtime.ts`, `shared/design/theme-types.ts`
- Modify: `lib/theme.ts`, `components/ThemeScript.tsx`, `shared/design/ThemeProvider.tsx`, `shared/design/index.ts`, `shared/antd/theme.ts`, `shared/antd/AntdProvider.tsx`, `context/AppShellContext.tsx` (expose `colorMode`/`setColorMode` alongside `theme`)
- Test: `tests/theme-mytutor.test.ts` (node), `tests/design/theme-runtime.spec.tsx`, `tests/design/theme-script.spec.ts` (vitest)

**Interfaces:**
- Consumes: Task 1 `validateTheme`, `compileTheme`; Task 2 `BUILTIN_THEME_SOURCES`, `THEMES`, `ANTD_THEMES`.
- Produces:
  - `shared/design/theme-types.ts`: TS types `ResolvedTheme`, `ShadowLayer`, `Gradient`, `ResolvedMode = "light" | "dark"`.
  - `shared/design/runtime.ts`: `registerTheme(json: unknown): { ok: true; id: string } | { ok: false; errors: string[] }` (validates with `builtins` = resolved built-ins and `reservedIds` = `THEME_IDS`); `isKnownThemeId(id: string): boolean`; `themeHasDark(id: string): boolean`; `listThemes(): { id: string; label: string; description: string; hasDark: boolean; builtin: boolean }[]`; `applyRuntimeThemeStyles(id: string): void` (writes/replaces `<style id="mt-runtime-theme">` with `themeCss(theme,{isDefault:false})` for non-built-ins; removes it for built-ins); `getAntdTokens(id: string, mode: ResolvedMode): object | null` (built-ins from `ANTD_THEMES[id][mode]`, runtime from `compileTheme(theme, mode).antdConfig`; `null` for unknown ids). `shared/design` does not import antd.
  - `shared/antd/theme.ts`: `antdThemeFor(themeId: string, mode: ResolvedMode): ThemeConfig` = `getAntdTokens(...)` (falling back to the default theme) plus `algorithm: theme.darkAlgorithm` from `antd` when `mode === "dark"`.
  - `lib/theme.ts`: `type ColorMode = "light" | "dark" | "system"`; `COLOR_MODE_STORAGE_KEY = "mytutoros-color-mode"`; `normalizeColorMode(value: unknown): ColorMode` (default `"light"`); `getStoredColorMode(): ColorMode`; `setColorMode(mode: ColorMode): void` (persist, apply, notify); `subscribeToColorModeChanges(listener: (mode: ColorMode) => void): () => void`; `resolveMode(mode: ColorMode, themeId: string, prefersDark: boolean): ResolvedMode` (`"light"` when the theme has no dark); `applyModeToDocument(resolved: ResolvedMode): void` (sets `data-mode`, `style.colorScheme`); `normalizeTheme` accepts `isKnownThemeId`.
  - `ThemeProvider` context adds `colorMode: ColorMode`, `resolvedMode: ResolvedMode`, `setColorMode(mode)`, `supportsDark: boolean`; subscribes to `matchMedia("(prefers-color-scheme: dark)")` change events when `colorMode === "system"`.
  - `ThemeScript` inline script: reads both keys, resolves `system` via `matchMedia`, sets `data-theme` and `data-mode` before paint; theme ids with dark come from generated `THEMES`.
  - `AntdProvider` uses `antdThemeFor(themeId, resolvedMode)`.

- [ ] **Step 1: Write failing tests**:
  - node `tests/theme-mytutor.test.ts`: `normalizeColorMode("dark") === "dark"`, `normalizeColorMode("sepia") === "light"`, `normalizeColorMode(undefined) === "light"`; `resolveMode("system","pop",true) === "dark"`; `resolveMode("system","pop",false) === "light"`.
  - vitest `tests/design/theme-runtime.spec.tsx`: `registerTheme` valid `extends: "pop"` JSON → `ok`, `isKnownThemeId` true, `applyRuntimeThemeStyles(id)` creates exactly one `style#mt-runtime-theme` whose text contains `[data-theme="<id>"]`; registering a second runtime theme and applying it replaces the style (still one element); invalid JSON (`roles.brand: "url(x)"`) → `ok: false`, no style element, `document.documentElement.dataset.theme` unchanged; light-only runtime theme with mode `dark` → `resolveMode` returns `"light"`; with `ThemeProvider` mounted and mode `system`, firing a mocked `matchMedia` change flips `data-mode` from `light` to `dark` without remount.
  - vitest `tests/design/theme-script.spec.ts`: evaluate the `ThemeScript` inline source against a jsdom document with storage `{theme: undefined}` → `data-theme="pop"`, `data-mode="light"`; `{theme:"mytutor", mode:"dark"}` → `mytutor`/`dark`; `{mode:"system"}` with `matchMedia` dark → `data-mode="dark"`; `{theme:"snow"}` → `pop`.
- [ ] **Step 2: Run** `npm run test:node && npx vitest run tests/design --maxWorkers=2` → FAIL.
- [ ] **Step 3: Implement** per Interfaces. Keep `initializeTheme()` behaviour (persist resolution) so existing visitors keep their stored id. `npm run architecture:check` must stay green (`shared/**` does not import `lib/`; `lib/theme.ts` may import `shared/design`).
- [ ] **Step 4: Run** `npm run test:node && npx vitest run tests/design --maxWorkers=2 && npm run typecheck && npm run architecture:check` → PASS.

### Task 6: Backend — theme ids, color mode, choices, contracts

**Files:**
- Modify: `application/mytutoros/api/routers/settings.py` (lines 179–227, 2215–2224), `application/mytutoros/services/settings/interface_settings.py` (`DEFAULT_UI_SETTINGS`), `application/mytutoros/services/config/settings_spec.py` (`_THEME_CHOICES`, new `_COLOR_MODE_CHOICES`, new spec)
- Create: `application/tests/api/test_theme_ids_parity.py`
- Modify tests: `application/tests/api/test_settings_theme_mytutor.py`, `application/tests/capabilities/test_setup_capability.py` (uses of `"dark"`/`"glass"` as `interface.theme` choices → `"pop"`/`"friendly"`), `application/tests/api/test_settings_router.py` only where a new field breaks an exact-dict assertion
- Regenerate: `npm run contracts:generate` in `application/web`

**Interfaces:**
- Produces: `BUILTIN_THEME_IDS = ("pop", "mytutor", "friendly", "mytutor-contrast")`, `LEGACY_THEME_IDS = ("light", "dark", "glass", "snow")`, `ThemeId = Literal["pop","mytutor","friendly","mytutor-contrast","light","dark","glass","snow"]` used by `UISettings.theme`, `UISettingsUpdate.theme`, `ThemeUpdate.theme`; `ColorMode = Literal["light","dark","system"]`; `UISettings.color_mode: ColorMode = "light"`; `UISettingsUpdate.color_mode: ColorMode | None = None`; `DEFAULT_UI_SETTINGS["color_mode"] = "light"` (theme default stays `"snow"`); `GET /api/settings/themes` → `{"themes": [{"id": "pop", "name": "Pop"}, {"id": "mytutor", "name": "MyTutorOS"}, {"id": "friendly", "name": "Friendly"}, {"id": "mytutor-contrast", "name": "High contrast"}]}`; `_THEME_CHOICES` the same four with the spec's descriptions; `SettingSpec(key="interface.color_mode", label="Colour mode", summary="Light, dark, or follow the system setting.", choices=light/dark/system)`.

- [ ] **Step 1: Write failing tests**:
  - `test_theme_ids_parity.py`: the ids of `application/web/shared/design/themes/*.theme.json` equal `set(BUILTIN_THEME_IDS)`.
  - `test_settings_theme_mytutor.py`: `PUT /api/settings/theme` accepts `pop`, `friendly`, `mytutor-contrast`; `neon` → 422; `PUT /api/settings/ui {"color_mode": "dark"}` → 200 and persisted; `{"color_mode": "sepia"}` → 422; a settings file with `{"theme": "dark"}` and no `color_mode` loads with `color_mode == "light"`; `GET /api/settings/themes` returns the four ids in order.
  - `test_setup_capability.py`: `apply_setting("interface.theme", "pop")` ok with `previous == "snow"`; revert test uses `"friendly"`; `"interface.color_mode"` offers `light/dark/system` and applies `"dark"`.
- [ ] **Step 2: Run** `cd application && python -m pytest tests/api/test_settings_theme_mytutor.py tests/api/test_theme_ids_parity.py tests/capabilities/test_setup_capability.py -q` → FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** the same pytest command plus `python -m pytest tests/api/test_settings_router.py tests/multi_user/test_grants_and_settings.py -q` → PASS. Then `cd web && npm run contracts:generate && npm run contracts:check` → up to date.

### Task 7: Settings → Appearance (themes, mode, previews, sync)

**Files:**
- Modify: `lib/theme.ts` (`appearanceThemeIds`), `features/settings/store/SettingsStore.tsx` (`UiSettings` adds `color_mode: ColorMode`; normalise on load; `updateColorMode`; apply via `setColorMode` where theme applies via `applyThemePreference`, lines ~91–148, 644, 779, 918–944, 2185–2315), `features/settings/store/UiSettingsProvider.tsx` (expose `colorMode`, `updateColorMode`), `features/settings/sections/AppearanceSettingsSection.tsx`, `components/settings/ThemePreviewCard.tsx`, `locales/*/app.json`
- Test: `tests/appearance-settings-page.test.ts`, `tests/settings/settings-store.test.ts`, `tests/settings/appearance-mode.spec.tsx` (new, vitest)

**Interfaces:**
- Consumes: Task 5 `ColorMode`, `normalizeColorMode`, `setColorMode`, `appearanceThemeIds`, `useTheme().supportsDark`, `listThemes()`; Task 6 `color_mode` field.
- Produces: `useUiSettings()` returns `colorMode: ColorMode` and `updateColorMode(next: ColorMode): Promise<void>` (staged like `updateTheme`). `lib/theme.ts:appearanceThemeIds()` returns `["pop","mytutor","friendly","mytutor-contrast"]` (registry order); the stale comment in `SettingsStore.tsx:91-94` about the backend schema is removed.
- UI copy (English keys, all locales): section description `"Pick a theme and whether it shows light or dark."`; mode row title `"Mode"`, options `"Light"`, `"Dark"`, `"Match system"`; unavailable note `"This theme has no dark version."`; replaces the old `"MyTutorOS uses a clean light theme…"` paragraph (delete that key from all locales).
- `ThemePreviewCard` props unchanged (`theme`, `label`, `selected`, `onSelect`) plus `mode: ResolvedMode`; preview draws with the theme's role colours for `mode`, its `shape.radius.card/control` scaled to the 160×96 viewBox, control border width, a hard or soft shadow rect from `shape.shadow.control`, and the label rendered in the theme's display font (`style={{ fontFamily: "var(<FONT_FAMILIES[display]>)" }}` via a generated mapping, not a raw family string).

- [ ] **Step 1: Write failing tests**:
  - `tests/theme-mytutor.test.ts`: `appearanceThemeIds()` deep-equals `["pop","mytutor","friendly","mytutor-contrast"]` for both `true` and `false`.
  - `tests/appearance-settings-page.test.ts`: the source renders `appearanceThemeIds().map` and a `t("Mode")` row after the theme grid and before `t("Code blocks")`; the old "only theme" copy is gone.
  - `tests/settings/settings-store.test.ts`: loading `{ui: {theme: "dark"}}` yields `theme === "pop"` and `color_mode === "light"`; `updateColorMode("dark")` marks the draft dirty; discard restores the previous mode and does not call `setColorMode`; apply calls `setColorMode("dark")` and sends `color_mode: "dark"` in the UI payload.
  - `tests/settings/appearance-mode.spec.tsx`: renders four theme tiles in order Pop, MyTutorOS, Friendly, High contrast; the Mode control is a radio group with accessible name "Mode" and three options; choosing "Dark" stages; when a light-only runtime theme is selected, "Dark" and "Match system" are disabled and the note is shown.
- [ ] **Step 2: Run** `npm run test:node && npx vitest run tests/settings --maxWorkers=2` → FAIL.
- [ ] **Step 3: Implement** per Interfaces; Mode control uses an existing `@/shared/ui` segmented/radio primitive.
- [ ] **Step 4: Run** `npm run test:node && npx vitest run tests/settings --maxWorkers=2 && npm run i18n:check && npm run typecheck` → PASS.

### Task 8: Shared kit, shell canvas and /design gallery

**Files:**
- Modify: `shared/ui/Button.tsx`, `shared/ui/antd-button.tsx`, `shared/ui/IconButton.tsx`, `shared/ui/Field.tsx`, `shared/ui/controls.tsx`, `shared/ui/Card.tsx`, `shared/ui/layout.tsx` (`Surface`), `shared/ui/Badge.tsx`, `shared/ui/StatusChip.tsx`, `shared/ui/Dialog.tsx`, `shared/ui/antd-overrides.css`, `shared/ui/styles.ts`, `shared/ui/registry.ts`, `features/app-shell/AppShell.tsx` (canvas line 76, skip-link `focus:bg-white` line 79), `features/design/GalleryPage.tsx`
- Test: `tests/integration/ui-primitives.spec.tsx`, `tests/design/gallery-theme-preview.spec.tsx` (new)

**Interfaces:**
- Consumes: Task 2 utilities; Task 5 `registerTheme`, `applyRuntimeThemeStyles`, `useTheme`.
- Produces: kit recipe in `shared/ui/styles.ts`: `controlChrome = "rounded-control border-control shadow-control transition-[transform,box-shadow] duration-[var(--motion-fast)] hover:shadow-control-hover hover:-translate-x-[var(--control-lift)] hover:-translate-y-[var(--control-lift)] active:shadow-control-active active:translate-x-[var(--control-lift)] active:translate-y-[var(--control-lift)]"` and `panelChrome = "rounded-card border-panel shadow-card"` (exact class strings may be adapted to the generated utility names; behaviour as written). `antd-overrides.css` applies the same variables to `.ant-btn`, `.ant-input`, `.ant-input-affix-wrapper`, `.ant-select-selector`, `.ant-picker`, `.ant-card`, `.ant-modal-content` (`box-shadow: var(--shadow-popover)`), `.ant-dropdown`/`.ant-popover` inner (`var(--shadow-popover)`, `rounded-card`). The `#ffffff` literals in `.mt-btn-start`/`.mt-btn-success` become `var(--color-brand-foreground)`-style role foregrounds. AppShell root: `bg-[var(--color-canvas)] bg-page-pattern bg-pattern`. Gallery: a "Themes" section rendering each theme × mode, and a developer-only "Preview theme JSON" textarea + "Preview" button that calls `registerTheme`, shows `errors` in a list, and applies the theme to a scoped preview frame (`data-theme` on a wrapper) without changing the user's preference.

- [ ] **Step 1: Write failing tests**:
  - `ui-primitives.spec.tsx`: `<Button>` and `<Card>` class lists contain `rounded-control`/`shadow-control` and `rounded-card`/`border-panel` respectively; focused `<Button>` keeps the `focus-visible` ring class.
  - `gallery-theme-preview.spec.tsx`: pasting `{"schemaVersion":1,"id":"demo","label":"Demo","description":"d","extends":"pop","roles":{"brand":"#5b21b6"}}` and clicking Preview shows no errors and sets `data-theme="demo"` on the preview wrapper only; pasting `{"roles":{"brand":"url(x)"}}` lists errors and leaves the wrapper unchanged; `localStorage["mytutoros-theme"]` is unchanged in both cases.
- [ ] **Step 2: Run** `npx vitest run tests/integration/ui-primitives.spec.tsx tests/design --maxWorkers=2` → FAIL.
- [ ] **Step 3: Implement** per Interfaces; register any new primitive in `registry.ts`; all gallery copy via `t()` in seven locales.
- [ ] **Step 4: Run** the same command plus `npm run i18n:check && npm run typecheck && npx eslint shared features/design features/app-shell` → PASS.

### Task 9: Feature migration batch A — learner surfaces

**Files (modify only class names / colour references; no behaviour):** `features/app-shell/**`, `features/learner-home/**`, `features/my-courses/**`, `features/learning-path/**`, `features/player/**`, `features/tutor/**` (incl. `tutor.module.css`)
- Create: `eslint/raw-design-classes.mjs`
- Test: existing specs under `tests/learner-home/**`, `tests/learner-courses/**`, `tests/product-shell/**`, `tests/platform/shell*.spec.tsx`; new `tests/design/no-raw-design-classes.spec.ts`

**Interfaces:**
- Consumes: Task 2 utilities; spec section 6 mapping tables (copied here):
  - Radius/shadow by element: badge/tag/kbd/tiny label → `rounded-chip`, no shadow; button/input/select/nav item/icon button/small tile → `rounded-control` (+ `shadow-control` if it had a shadow); card/list container/panel/notice → `rounded-card` + `shadow-card`; hero/modal/drawer/large shell surface → `rounded-panel` + `shadow-raised`/`shadow-popover`; avatar/dot/pill → `rounded-full`. Fallback by size: `rounded`,`rounded-sm` → chip; `rounded-md`,`rounded-lg` → control; `rounded-xl`,`rounded-2xl` → card; `rounded-3xl` → panel; `shadow`,`shadow-sm` → card; `shadow-lg`+ → raised/popover.
  - Colour by meaning: neutral greys → `surface*`/`text*`/`border*` utilities; white panels → `bg-surface`/`bg-card`; status → `success|warning|danger|info` and `-surface`/`-foreground`; accent tints → `teal|violet|rose`; brand-coloured text (`text-primary` used on text) → `text-brand-text`; SVG fills/strokes → `var(--color-…)`.
- Produces: `eslint/raw-design-classes.mjs` exporting `RAW_DESIGN_CLASS_PATTERNS: RegExp[]` (the patterns below; reused by the lint rule in Task 11), and `tests/design/no-raw-design-classes.spec.ts` with a `SCAN_FOLDERS` list extended by Tasks 10–11: fails listing `file:line` for any match of `\brounded(-(sm|md|lg|xl|2xl|3xl))?\b`, `\bshadow(-(sm|md|lg|xl|2xl))?\b`, `\b(bg|text|border|fill|stroke|from|to|via|ring|outline|divide|placeholder|decoration)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b`, `\b(bg|text|border|fill|stroke|ring)-(white|black)\b`, `#[0-9a-fA-F]{3,8}\b`, `rgba?\(` in `.ts/.tsx/.css` under the batch's folders (excluding `shared/ui/**`, `shared/design/**`, `tests/**`, `vendor/**` unless listed).

- [ ] **Step 1: Write the scan test** with the batch-A folder list → run `npx vitest run tests/design/no-raw-design-classes.spec.ts` → FAIL listing current hits.
- [ ] **Step 2: Migrate** batch A per the tables (check `git status` per file first; skip and report files with foreign edits).
- [ ] **Step 3: Run** the scan test → PASS; `npx vitest run tests/learner-home tests/learner-courses tests/product-shell tests/platform --maxWorkers=2 --testTimeout=30000 && npm run typecheck && npx eslint features/app-shell features/learner-home features/my-courses features/learning-path features/player features/tutor` → PASS.
- [ ] **Step 4: Screenshot** Learn home and lesson player at 1440 in Pop light, Pop dark, MyTutorOS light → `.ui-audit-redesign/theme-system/t9-*.png`; check no white panels or dark-on-dark text in dark.

### Task 10: Feature migration batch B — discover, platform, studio

**Files:** `features/market/**`, `features/platform/**` (incl. `*.module.css`), `features/studio/**` (incl. `builder/LessonHeroArt.tsx`, `builder/blockVisuals.tsx`), `features/product-shell/**`, `features/multi-user/**`, `features/operator/**`
- Test: scan test extended with batch-B folders; existing specs `tests/product-shell/market-shell.spec.tsx`, `tests/market-*.spec.tsx`, `tests/platform/**`, studio specs.

**Interfaces:** Consumes Task 9 scan helper and mapping tables. Illustration components (`HeroArt`, `LessonHeroArt`, `blockVisuals`, `CoverArt` consumers) take colours from `var(--color-…)` roles; if a hue-per-item effect needs varied colours (e.g. course `hue`), keep the computed `hsl()`/`oklch()` from data but derive lightness from mode via a CSS variable `--art-lightness` defined per mode in the theme block (add it to the format only if needed, through Task 1's modules and all themes).

- [ ] **Step 1: Extend scan folders** → FAIL with batch-B hits.
- [ ] **Step 2: Migrate** batch B.
- [ ] **Step 3: Run** scan → PASS; affected specs, `npm run typecheck`, `npx eslint features/market features/platform features/studio features/product-shell features/multi-user features/operator` → PASS.
- [ ] **Step 4: Screenshot** Discover and Studio builder at 1440 in Pop light/dark and Friendly light → `.ui-audit-redesign/theme-system/t10-*.png`.

### Task 11: Feature migration batch C, lint guard, vendor check

**Files:** `features/settings/**`, `features/chat/**`, `features/runtime-status/**`, `features/design/**`, `features/learner-*` leftovers, `components/**`, `app/**` (incl. `globals.css` raw colours outside `.prose pre` code styling), `shared/blocks/**`, non-kit `shared/**`; create `eslint/design-plugin.mjs`; modify `eslint.config.mjs`
- Test: scan test covering all feature folders; `npm run lint`

**Interfaces:**
- Produces: `eslint/design-plugin.mjs` with rule `design/no-raw-design-classes` that reports any `Literal` string or `TemplateElement` raw text matching `RAW_DESIGN_CLASS_PATTERNS` (Task 9). Registered in `eslint.config.mjs` in the existing `files: ["app/**/*.{ts,tsx}", "components/**/*.{ts,tsx}", "features/**/*.{ts,tsx}"]` block as `"design/no-raw-design-classes": "error"`, message `"Use theme-owned names (rounded-chip|control|card|panel, shadow-control|card|raised|popover, role colours). See DESIGN_SYSTEM.md."`. A separate plugin rule leaves the existing `no-restricted-syntax` warn entries untouched. CSS modules are covered by the scan test, not ESLint.
- Vendor: `vendor/thinking-orbs` and code-block syntax themes keep their colours if Task 12 screenshots show them readable in Pop/MyTutorOS dark; otherwise map to roles.

- [ ] **Step 1: Extend scan to all feature folders** → FAIL with batch-C hits.
- [ ] **Step 2: Migrate** batch C.
- [ ] **Step 3: Add the lint rule.** Run `npx eslint features/__lint_probe__.tsx` on a temporary probe file containing `className="rounded-lg bg-slate-100"` → 2 errors; delete the probe.
- [ ] **Step 4: Run** scan → PASS; `npm run lint` → 0 errors.

### Task 12: Full verification and evidence

**Files:** `.ui-audit-redesign/theme-system/**` (screenshots), `DESIGN_SYSTEM.md` (themes section: JSON format, modes, utilities, lint rule, how to add a theme), `docs/superpowers/specs/2026-11-07-theme-system-design.md` (no change unless a decision changed)

- [ ] **Step 1: Run** `npm run check:fast` in `application/web` → exit 0 (tokens, contracts, architecture, typecheck, node tests, vitest, lint, i18n).
- [ ] **Step 2: Run** `cd application && python -m pytest tests/api tests/capabilities/test_setup_capability.py tests/multi_user -q` → PASS.
- [ ] **Step 3: Build** `MYTUTOROS_NEXT_DIST_DIR=.next-prod npm run build` (PowerShell: `$env:MYTUTOROS_NEXT_DIST_DIR='.next-prod'; npm run build`) → success; delete `.next-prod`; restore `tsconfig.json`/`next-env.d.ts` if rewritten.
- [ ] **Step 4: Screenshots** with the Playwright capture setup on `:3300`, `nextjs-portal` hidden: 4 themes × light/dark × 1440/1024/390 × Learn home, lesson player, Discover, Studio builder, Settings → Appearance → `.ui-audit-redesign/theme-system/<theme>-<mode>-<width>-<page>.png`; plus MyTutorOS light before/after at 1440. Review every dark capture for light-only colours and every Pop capture for visible focus (tab to a button and capture once per theme).
- [ ] **Step 5: Landmarks**: run the existing landmark/fidelity audit (`tests/e2e/release-ui-matrix.audit.ts` per its header) in Pop and MyTutorOS → widths within 2 px.
- [ ] **Step 6: First paint**: with the production build, set `mytutoros-color-mode=dark`, hard-reload with CPU throttling ×6 and record a performance trace; the first painted frame has the dark canvas.
- [ ] **Step 7: Update `DESIGN_SYSTEM.md`** themes section; report changed files, skipped files (foreign edits), screenshots and command outputs to the owner. No commit unless asked.
