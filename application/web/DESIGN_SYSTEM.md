# Design system

The product UI is generated from one token source and assembled from one wrapper
kit. Feature code never owns design values and never imports `antd` directly.

## Token pipeline

```
shared/design/source/primitives.mjs   ramps, type scale, space, radii, shadows, motion
shared/design/source/themes.mjs       semantic role maps per theme
shared/design/source/generate.mjs     emitters
                │  npm run tokens:build
                ▼
shared/design/generated/tokens.css         :root scales + [data-theme] blocks
shared/design/generated/tokens.ts          THEMES, ThemeId, ROLES, LAYOUT
shared/design/generated/antd-themes.ts     ThemeConfig per theme
shared/design/generated/tailwind-theme.cjs Tailwind extend values
shared/design/generated/tokens.json        machine-readable contract
```

- `npm run tokens:check` fails when a generated file is stale. Never edit
  `shared/design/generated/**`; change the source and rebuild.
- Primitives are theme-independent (`--text-*`, `--space-*`, `--radius-*`,
  `--layout-*`). Semantic roles (`canvas`, `surface`, `card`, `text`,
  `text-muted`, `border`, `primary`, `brand-soft`, `teal`, `violet`, `rose`,
  `success`, `warning`, `danger`, `info`) are defined per theme.
- A themed CSS variable holds a complete colour, so Tailwind colour utilities
  work through `color-mix` (see `tailwind.config.js`). Use the generated
  utilities: `bg-card`, `bg-muted`, `text-muted-foreground`, `border-border`,
  `bg-primary`, `text-success`, `rounded-card`, `rounded-control`,
  `shadow-card`.
- Layout dimensions come from `LAYOUT` and are consumed as CSS variables, e.g.
  `h-[var(--layout-topbar-height)]`,
  `max-w-[var(--layout-studio-canvas-width)]`,
  `w-[var(--layout-sidebar-width)]`.
- Do not add raw hex colours, arbitrary `text-[NNpx]` sizes, or `dark:`
  utilities. Dark mode and any future user theme are `[data-theme]` token sets;
  `dark:` utilities are lint-flagged.

## Themes

`THEMES` in `shared/design/generated/tokens.ts` is the registry
(`mytutor`, `mytutor-contrast`). The runtime is
`shared/design/ThemeProvider.tsx`:

1. `lib/theme` persists the preference and notifies subscribers.
2. `ThemeProvider` subscribes with `useSyncExternalStore` and writes
   `<html data-theme="…">` plus `colorScheme`.
3. CSS token blocks switch in one attribute write — no React re-render of
   feature code and no per-theme stylesheet import.
4. `components/ThemeScript.tsx` applies the stored theme before paint.

To add a theme: add a definition in `source/themes.mjs`, run
`npm run tokens:build`. It appears automatically in `useTheme()`, the
Appearance settings section and `/design`.

## Component kit

`shared/ui/**` is the only place that imports `antd` or `@ant-design/x`
(enforced by `eslint.config.mjs`). Layout:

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

One shell, four modes, five fixed slots (`.domain-ui-plan/01-scope.md`):

- `features/app-shell/AppShell.tsx` — the one product shell: 240 px rail, 64 px
  topbar, scrolling `main` (`fullBleed` for course-scoped studio panes). Used by
  Learn, Discover (including signed-out visitors on the anonymous rail), Create
  and Operate.
- `features/app-shell/nav.ts` — the rail model, compiled from
  `GET /api/v1/ui/context` (`railFromContext`): one row per compiled mode, then
  the active mode's sections (slot 2 onward; slot 1 renders as the mode row).
  `anonymousRail()` is the signed-out variant (Discover only). There is no
  client-side role→capability mapping anywhere.
- `features/platform/ui-context.ts` — the context store: one fetch, TTL + ETag
  revalidation, fail-closed on error (shell error, never a guessed nav).
- `features/product-shell/StudioShell.tsx` — course-scoped studio chrome inside
  the one shell: back, title, draft state, tabs, save/publish.
- `features/studio/builder/BlockLibrary.tsx` — the builder's block-first left
  column (default); `Structure` keeps the outline one tab away. The AI
  assistant card exists only when `capabilities.agent.available` is true.

Retired: `WorkspaceShell`/`MarketShell`/`MarketFrame`/`StudioListShell`
(top-nav chrome) — market and studio render inside the one shell.

Every shell scrolls its own `main`; `html`/`body` are `overflow: hidden`.

## Checks

```bash
npm run tokens:check        # generated artifacts match source
npm run typecheck
npm run lint                # includes antd-import and dark: restrictions
npm run architecture:check  # dependency-cruiser layering
npm run i18n:check          # locale parity + literal-text audit
npm run test:unit
```

See `AGENTS.md` for workflow rules and the visual-fidelity contract.
