# Violet rebrand and builder redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make violet the product's brand everywhere, then rebuild the studio builder surfaces to match the owner's purple reference.

**Architecture:** The `brand` roles in `shared/design/source/themes.mjs` drive Tailwind's `primary`/`accent` and antd's `colorPrimary`, so one token change flips every page. Shell and builder components are then restyled with token utilities only. The studio header absorbs the account cluster through a small React context, so the global top bar can be skipped on `/create/courses/**`.

**Tech Stack:** Next.js 16 (read `node_modules/next/dist/docs/` before touching routing), React 19, Tailwind via generated tokens, antd 6 through `@/shared/ui/antd`, i18next, Vitest + Testing Library, node:test for token contracts.

**Spec:** `docs/superpowers/specs/2026-11-06-violet-rebrand-and-builder-redesign-design.md`

All paths below are relative to `application/web/` unless they start with `.ui-audit-redesign/` or `docs/` (repo root). Commands run from `application/web/` in PowerShell.

## Global Constraints

- Do not commit, push, stash or reset. The tree is shared with another workstream. Skip every "commit" step the skill template would add.
- New screenshots and reports go in `.ui-audit-redesign/` only. Never write into `.ui-audit/`.
- No raw hex/rgb, no `dark:`, no arbitrary `text-[NNpx]` in feature code. Values come from `shared/design/source/*.mjs` then `npm run tokens:build`. Never hand-edit `shared/design/generated/**`.
- Import antd only through `@/shared/ui/antd` or `@/shared/ui`.
- Every new string goes through `t()` and into all seven `locales/{en,zh,de,fr,pl,uk,vi}/app.json`; run `npm run i18n:check`.
- Presentational only: no change to fetch, draft, autosave, CSRF, enrollment or drag-and-drop behavior.
- Real data only. No dead controls. No "Check Answer" button.
- Landmark geometry stays: sidebar 240, topbar 64, builder 260 / 760 / 320 (`tests/design-token-parity.test.ts` pins it).
- Default primary is `#7c3aed`. `info` and the soft-blue callout stay blue. Illustrations (`CoverArt`, `HeroArt`) keep their palettes.
- Heavy jobs run one at a time in the foreground: `npx vitest run <spec> --maxWorkers=2 --testTimeout=30000`.
- The purple reference image is not on disk. Shades below come from the handoff's description; Task 10 compares against the image if the owner has saved it into `.ui-audit-redesign/`.

## Review Focus

1. Pages outside `/create/courses/**` (including the signed-out `/discover`) keep the global top bar and search. Pinned in Task 3.
2. Studio at narrow widths: the rail is a drawer and the header's button opens it. Pinned in Tasks 3 and 4.
3. The high-contrast theme still passes every contrast pair with the darker violet. Pinned in Task 1.
4. A lesson with no objectives, no blocks and no description shows a hero with no empty "0 blocks" meta. Pinned in Task 7.
5. A library search with no matches inside an active tab shows the empty message, and click-to-insert still dispatches `add_block` while a tab is active or the draft is blocked. Pinned in Task 6.

---

## Checkpoint 1: tokens, rail, single header

### Task 1: Violet brand tokens

**Files:**
- Modify: `shared/design/source/themes.mjs`, `shared/design/source/generate.mjs`
- Regenerate: `shared/design/generated/**` (via `npm run tokens:build`)
- Test: `tests/design-token-parity.test.ts`, `tests/shared-antd/antd-provider.spec.tsx`

**Interfaces:**
- Produces: roles `brandSoftBorder` (`--color-brand-soft-border`) and `gradientBrand` (`--gradient-brand`); Tailwind utilities `border-brand-soft-border` / `bg-brand-soft-border` and `bg-gradient-brand`.

- [ ] **Step 1: Write the failing tests**
  - `tests/shared-antd/antd-provider.spec.tsx`: replace the literal `"#2563eb"` with `ROLES.brand.toLowerCase()` imported from `@/shared/design/generated/tokens`.
  - `tests/design-token-parity.test.ts`: add `test("the default theme brand is violet")` asserting `tokensJson.themes.mytutor.roles.brand === "#7c3aed"` and `tokensJson.themes["mytutor-contrast"].roles.brand === "#5b21b6"`; extend `"tailwind consumes the generated theme"` with `assert.match(tailwindTs, /gradient-brand/)` and `assert.match(tailwindTs, /soft-border/)`.
- [ ] **Step 2: Run to verify failure** — `npm run test:node` fails on the brand assertions; `npx vitest run tests/shared-antd --maxWorkers=2 --testTimeout=30000` passes only after the token change (it compares to the generated value).
- [ ] **Step 3: Edit `themes.mjs`.** Add the two roles to `SEMANTIC_ROLES` and to both theme objects. Values:
  - Default: `brand #7c3aed`, `brandHover #6d28d9`, `brandStrong #5b21b6`, `brandSoft #f5f3ff`, `brandSoftForeground #5b21b6`, `brandSoftBorder #ddd6fe`, `focusRing #7c3aed`, `canvas #faf9ff`, `gradientBrand linear-gradient(120deg, #7c3aed 0%, #6d28d9 55%, #4c1d95 100%)`, `gradientHero linear-gradient(105deg, #ede9fe 0%, #f5f3ff 45%, #ccfbf1 100%)`.
  - High contrast: `brand #5b21b6`, `brandHover #4c1d95`, `brandStrong #2e1065`, `brandSoft #ede9fe`, `brandSoftForeground #4c1d95`, `brandSoftBorder #5b21b6`, `focusRing #5b21b6`, `gradientBrand linear-gradient(120deg, #5b21b6 0%, #2e1065 100%)`, same `gradientHero` as default. Canvas stays `#ffffff` (the theme is defined as pure white; this is a deliberate exception to "tint both themes").
  - Add contrast pairs: `{ fg: "brand", bg: "canvas", min: 4.5, role: "link on canvas" }` and `{ fg: "brandForeground", bg: "brandStrong", min: 4.5, role: "label on strong brand" }`.
  - Leave `info*` roles untouched.
- [ ] **Step 4: Edit `generate.mjs`.** In the Tailwind `colorMap.brand` add `"soft-border": alpha("--color-brand-soft-border")`; in `backgroundImage` add `"gradient-brand": "var(--gradient-brand)"`.
- [ ] **Step 5: Regenerate and verify** — `npm run tokens:build`, then `npm run tokens:check`, `npm run test:node`, `npx vitest run tests/shared-antd --maxWorkers=2 --testTimeout=30000`. Expected: all pass, including every contrast pair in both themes.
- [ ] **Step 6: Stray-blue audit.** Run `rg "(bg|text|border|ring|from|to|via|fill|stroke)-(blue|sky|indigo|cyan)-" features shared app components` and `rg "var\(--info" shared features --glob "*.css"`. Each hit that expresses brand/primary/selected becomes a token utility; hits that are informational (callouts, info chips) or illustration stay. List what you changed and what you deliberately kept in `.ui-audit-redesign/check/violet-report.md`.

### Task 2: Lavender rail

**Files:**
- Modify: `features/app-shell/Sidebar.tsx`, `features/app-shell/AppShell.tsx` (drawer class)
- Test: `tests/product-shell/sidebar.spec.tsx`

**Interfaces:** none new. `Sidebar`'s props are unchanged.

- [ ] **Step 1: Add failing tests** to `sidebar.spec.tsx` (existing four tests stay as they are):
  - `"brands the rail with a tile, not the PNG logo"`: `container.querySelector("img")` is null and the link named "MyTutorOS" points to `/learn/today`.
  - `"marks the active row as a purple pill"`: the "My Courses" link's class contains `bg-primary` and `text-primary-foreground`; the "Learn" link's does not contain `bg-primary`.
  - `"uses the lavender rail surface"`: `screen.getByRole("complementary", { name: "Product sidebar" })` has class `bg-brand-soft`.
- [ ] **Step 2: Run to verify failure** — `npx vitest run tests/product-shell/sidebar.spec.tsx --maxWorkers=2 --testTimeout=30000`.
- [ ] **Step 3: Restyle `Sidebar.tsx`.**
  - `<aside>` default class: replace `border-border bg-card` with `border-brand-soft-border bg-brand-soft`; use the same classes for the drawer variant in `AppShell.tsx`.
  - `BrandRow`: drop `next/image`; render a `h-9 w-9 rounded-xl bg-gradient-brand text-brand-foreground` tile containing lucide `GraduationCap` (size 18, `aria-hidden`), then the "MyTutorOS" text.
  - `RailRow`: wrap the icon in a `h-7 w-7 rounded-lg` tile (`bg-card text-brand-soft-foreground` inactive; `bg-white/20` active). Active row: `bg-primary text-primary-foreground shadow-sm`; inactive hover: `hover:bg-card/70`.
  - `WorkspaceGroup` active: `bg-card text-brand-soft-foreground shadow-sm` (accent would vanish on lavender).
  - `CreatorPromo`: `border-brand-soft-border bg-card`, no gradient; its link becomes `bg-primary text-primary-foreground`.
- [ ] **Step 4: Run tests** — sidebar spec plus `tests/product-shell/shell.spec.tsx`; expected pass.

### Task 3: Account cluster and header handoff in `AppShell`

**Files:**
- Create: `features/app-shell/AccountCluster.tsx`, `features/app-shell/ShellChrome.tsx`
- Modify: `features/app-shell/TopBar.tsx`, `features/app-shell/AppShell.tsx`, `features/product-shell/ProductAppShell.tsx`, `features/platform/shell/routes.ts`
- Test: create `tests/product-shell/studio-header.spec.tsx`

**Interfaces:**
- Produces:
  - `AccountCluster(props: Pick<TopBarProps, "userName" | "admin" | "onSignOut" | "language" | "onLanguageChange">): JSX.Element` — renders `TopBarNotifications` then `AvatarMenu` in a `flex items-center gap-2.5` span; `TopBar`'s signed-in branch uses it.
  - `interface ShellChrome { account: React.ReactNode; openMenu: () => void }`, `ShellChromeProvider` (a context provider), `useShellChrome(): ShellChrome | null` (null outside `AppShell`).
  - `isStudioCourseRoute(pathname: string | null): boolean` in `routes.ts`, matching `/^\/create\/courses\/[^/]+/`.
  - `AppShell` prop `ownHeader?: boolean` (default false): when true it does not render `TopBar`. It always provides `ShellChrome` with `account = <AccountCluster …/>` and `openMenu` opening the existing drawer.

- [ ] **Step 1: Write failing tests** in `studio-header.spec.tsx` (mock `next/navigation`, `react-i18next`, and stub `@/features/learner-home/notifications/TopBarNotifications` and `@/features/app-shell/AvatarMenu` to simple spans):
  - `isStudioCourseRoute`: true for `/create/courses/c1/builder` and `/create/courses/c1`; false for `/create`, `/create/courses`, `/create/paths/p1`, `/discover`, `null`.
  - `"keeps the global top bar by default"`: `AppShell` without `ownHeader` renders the search field named "Search courses, lessons, or topics".
  - `"skips the top bar when the studio owns the header"`: with `ownHeader`, that search field is absent, and a child using `useShellChrome()` renders `chrome.account` (the stubbed avatar is on screen).
  - `"opens the rail drawer from the header"`: a child button calling `chrome.openMenu()` results in two `complementary` landmarks named "Product sidebar" (desktop rail plus drawer).
- [ ] **Step 2: Run to verify failure** — `npx vitest run tests/product-shell/studio-header.spec.tsx --maxWorkers=2 --testTimeout=30000`.
- [ ] **Step 3: Implement** the interfaces above. `ProductAppShell` passes `ownHeader={isStudioCourseRoute(pathname)}` next to the existing `fullBleed`. Keep `fullBleed` as it is.
- [ ] **Step 4: Run** the new spec plus `tests/product-shell` and `tests/platform/shell*.spec.tsx`; expected pass.

### Task 4: Single studio header

**Files:**
- Modify: `features/product-shell/StudioShell.tsx`
- Test: `tests/product-shell/studio-shell.spec.tsx`

**Interfaces:**
- Consumes: `useShellChrome()` and `ShellChromeProvider` from Task 3.
- Produces: no prop changes to `StudioShellProps`.

- [ ] **Step 1: Update and add tests.**
  - Replace `"links the course titles down to the selected lesson"` with a breadcrumb test: `getByRole("navigation", { name: "Breadcrumb" })` contains a link "Linear algebra" to `/create/courses/c1/course`, then "Module 1", then "Vectors"; the last item has `aria-current="page"`. With neither `moduleTitle` nor `lessonTitle`, only the course link renders (no filler text).
  - `"shows no account cluster or drawer button outside the app shell"`: no button named "Open navigation".
  - `"renders the shell's account cluster and a drawer opener"`: wrap in `ShellChromeProvider` with `account={<span>acct</span>}` and an `openMenu` mock; "acct" is visible, clicking "Open navigation" calls `openMenu` once.
  - Keep every other existing test (Publish, undo/redo, save toasts, overflow menu) unchanged.
- [ ] **Step 2: Run to verify failure** — `npx vitest run tests/product-shell/studio-shell.spec.tsx --maxWorkers=2 --testTimeout=30000`.
- [ ] **Step 3: Implement.** Left: drawer button (`lg:hidden`, `aria-label` "Open navigation", lucide `Menu`) only when `useShellChrome()` is non-null; back arrow; book tile with `bg-gradient-brand`; breadcrumb `<nav aria-label={t("Breadcrumb")}><ol>` with `/` separators, truncating, followed by the existing "Draft · {draftState}" text. Right: after the "More actions" dropdown add a divider and `{chrome?.account}`. Tabs, undo/redo, Preview, Save and Publish keep their current behavior and breakpoints; purple comes from the tokens. Add i18n key "Breadcrumb".
- [ ] **Step 4: Run** the spec; expected pass.

### Task 5: Checkpoint 1 gate

**Files:** `.ui-audit-redesign/compare/index.html` (stale banner), `.ui-audit-redesign/check/violet-report.md`

- [ ] **Step 1: Full checks, one at a time** — `npm run tokens:check`, `npm run typecheck`, `npx eslint` on every changed file, `npm run architecture:check`, `npm run i18n:check`, `npx vitest run tests/product-shell tests/shared-antd tests/studio tests/market tests/learner --maxWorkers=2 --testTimeout=30000` (use the glob forms the repo's existing market/learner specs need), `npm run test:node`. Expected: all pass. Report any pre-existing failure separately; do not mask it.
- [ ] **Step 2: Anonymous capture** — start or reuse the dev server on `:3200` (first compile can take 60 s+), then from `.ui-audit-redesign/` run `node capture-check.mjs after-violet-discover-1440 /discover 1440 900` and the same at `1024` and `390`. Open the images: lavender rail, purple logo tile and active pill, purple buttons and focus ring, tinted canvas, no stray blue. Copy findings into `violet-report.md`.
- [ ] **Step 3: Mark the compare board stale.** Add a visible banner at the top of `.ui-audit-redesign/compare/index.html`: measured against the blue mockups before the 2026-11-06 violet rebrand; scores no longer apply. Do not re-score.
- [ ] **Step 4: Checkpoint review.** Stop and show the owner the captures and the report before starting Checkpoint 2.

---

## Checkpoint 2: builder surfaces

### Task 6: Block Library tabs and 3-column grid

**Files:**
- Modify: `features/studio/builder/BlockLibrary.tsx`, `features/studio/builder/blockVisuals.tsx`
- Test: create `tests/studio/block-library.spec.tsx` (use `renderWorkspace` and `contentOf/module/lesson` from `tests/studio/helpers.tsx`)

**Interfaces:**
- Produces: `GROUP_FILTER_LABELS: Record<PaletteGroup, string>` in `blockVisuals.tsx` = `{ content: "Basic", interactive: "Interactive", media: "Media", advanced: "Advanced" }`.
- BlockLibrary keeps `({ agentAvailable }: { agentAvailable?: boolean })`.

- [ ] **Step 1: Write failing tests:**
  - Four tabs named Basic, Interactive, Media, Advanced inside a tablist "Block categories", none selected at first; the four regions Content, Interactive, Media, Advanced are all visible.
  - Clicking "Interactive" sets `aria-selected="true"` and leaves only the Interactive region; clicking it again shows all four.
  - With "Basic" selected, typing "quiz" in "Search blocks" shows "No blocks match that search."
  - The tile grid class matches `/grid-cols-3/`.
  - Clicking the "Text" tile calls `draft.dispatch` with `[expect.objectContaining({ op: "add_block" })]`, also while a tab is selected. With a draft whose `status` is blocked, tiles are disabled.
- [ ] **Step 2: Run to verify failure** — `npx vitest run tests/studio/block-library.spec.tsx --maxWorkers=2 --testTimeout=30000`.
- [ ] **Step 3: Implement.** Local state `filter: PaletteGroup | null` (null = all); tab click toggles. Filter sections by `filter` before the search filter. Tiles: `grid-cols-3 gap-2`, `rounded-xl border border-border bg-card`, hover `border-brand-soft-border`, pale-lavender icon chip (`IconChip tone="violet" size="sm"` for every tile), 11px label. Section headings stay uppercase. Drag, click-to-insert and tooltip code are untouched. The tab-toggle behavior is a provisional reading of the reference (all four labels visible); revisit it against the image in Task 10. Add i18n key "Block categories" ("Basic" if absent).
- [ ] **Step 4: Run** the spec and `tests/studio/toolbar-palette.spec.tsx`, `tests/studio/canvas.spec.tsx`; expected pass.

### Task 7: Purple lesson hero

**Files:**
- Modify: `features/studio/builder/LessonHero.tsx`
- Create: `features/studio/builder/LessonHeroArt.tsx`
- Test: create `tests/studio/lesson-hero.spec.tsx`

**Interfaces:**
- Produces: `LessonHeroArt(): JSX.Element` — decorative inline SVG, `aria-hidden`, drawn with `currentColor` and opacity (no hex, no brand marks).
- `LessonHeroProps` unchanged: `{ lesson: OutlineLesson; courseDescription?: string; lessonTotal?: number }`.

- [ ] **Step 1: Write failing tests:**
  - Renders the pill "Lesson 2 of 5" (from `lesson.index = 1`, `lessonTotal = 5`), the title, and the first objective as the intro (falling back to `courseDescription`).
  - Meta row shows "3 blocks" and "2 objectives" for a lesson with 3 blocks and 2 objectives, and omits both when the counts are 0 (an empty lesson with no description renders only the pill and title).
  - The header has class `bg-gradient-brand`; the art is `aria-hidden`.
- [ ] **Step 2: Run to verify failure** — `npx vitest run tests/studio/lesson-hero.spec.tsx --maxWorkers=2 --testTimeout=30000`.
- [ ] **Step 3: Implement.** `<header className="relative overflow-hidden rounded-2xl bg-gradient-brand p-6 text-brand-foreground shadow-raised">`, pill `rounded-full bg-white/20`, title in white, intro `text-brand-foreground/90`, meta row from `lesson.lesson.blocks.length` and `lesson.lesson.objectives?.length` using existing key `"{{count}} block"`/`"{{count}} blocks"` and new keys `"{{count}} objective"`/`"{{count}} objectives"`; art on the right, hidden below `sm`.
- [ ] **Step 4: Run** the spec and `tests/studio/canvas.spec.tsx` (its "renders the lesson hero" test must still pass).

### Task 8: Light-purple quiz panel

**Files:**
- Modify: `shared/blocks/BlockView.tsx`, `shared/blocks/blocks.module.css`
- Test: `tests/studio/canvas.spec.tsx`

- [ ] **Step 1: Write failing tests** in `canvas.spec.tsx`: a canvas with a `quiz.single_choice` block (build it with `block()` from helpers; fill every field the contract requires) renders a `fieldset` inside `[data-canvas-block]` whose class matches `/quiz/`; and `queryByRole("button", { name: /check answer/i })` is null.
- [ ] **Step 2: Run to verify failure** — `npx vitest run tests/studio/canvas.spec.tsx --maxWorkers=2 --testTimeout=30000`.
- [ ] **Step 3: Implement.** Add `className={styles.quiz}` to the root of the four quiz cases in `BlockBody` (`quiz.single_choice`, `quiz.multiple_choice`, `quiz.true_false` fieldsets and the `quiz.fill_blank` div). In `blocks.module.css`: `.quiz` = `margin: 0; padding: 18px 20px; background: var(--accent); border: 1px solid color-mix(in srgb, var(--primary) 45%, transparent); border-radius: 14px;`; `.quiz legend` bold, `var(--accent-foreground)`; `.option:has(input:checked)` becomes `background: var(--card); border-color: var(--primary); box-shadow: 0 0 0 1px var(--primary);`. Leave `.callout` (info), `.feedback` and success/danger states unchanged. Check `.surface-dock .option` still reads well.
- [ ] **Step 4: Run** the spec plus `tests/learner` and `tests/studio/tabs.spec.tsx` (the Preview tab renders the same blocks).

### Task 9: Inspector: Block Settings / Style / Advanced

**Files:**
- Modify: `features/studio/builder/InspectorPanel.tsx`
- Delete (only if no other file imports it): `features/studio/builder/ContentBlocksPalette.tsx`
- Test: create `tests/studio/inspector-panel.spec.tsx` (use `renderWorkspace` with `blockId` set to a `quiz.single_choice` block)

**Interfaces:** `InspectorPanel(): JSX.Element`, no props. The existing editors (`BlockEditor`, `BlockSettings`, `LessonSettings`, `BlockToolbar formatOnly`) are reused as they are.

- [ ] **Step 1: Write failing tests:**
  - Tablist "Inspector sections" has tabs "Block Settings", "Style", "Advanced"; there is no "Properties" or "AI Assist" tab.
  - Default tab shows the quiz editor (textbox "Question"). "Style" shows the combobox "Block tone"; "Advanced" hides the "Question" textbox.
  - The AI tip card shows a disabled button "Open AI Assistant".
  - With no block selected, the heading "Lesson settings" shows and "Content Blocks" does not.
- [ ] **Step 2: Run to verify failure** — `npx vitest run tests/studio/inspector-panel.spec.tsx --maxWorkers=2 --testTimeout=30000`.
- [ ] **Step 3: Implement.** Replace the two tab levels with one tablist (`TabButton` already exists; active = purple `border-primary text-primary`). Block Settings tab: block identity row (chip, name, summary), then lesson settings when no block is selected, else `BlockEditor` (with `BlockToolbar formatOnly` for `rich_text`). Style tab: the current tone select. Advanced tab: `BlockSettings`. Drop the `ai` tab state and the `ContentBlocksPalette` block (it duplicates the left library's types; this is my call, and the left library still inserts every type but video). Bottom of the Block Settings tab: a purple AI tip card (`rounded-xl border border-brand-soft-border bg-brand-soft p-3`, violet `IconChip`, existing copy "Generate content, improve explanations, create quizzes and more."), with the existing disabled "Open AI Assistant" button wrapped in a `Tooltip` "Not available yet". Add i18n key "Block Settings" if absent.
- [ ] **Step 4: Run** the spec and every `tests/studio` spec; expected pass.

### Task 10: Checkpoint 2 gate and report

**Files:** `.ui-audit-redesign/check/violet-report.md`

- [ ] **Step 1: Full checks** exactly as in Task 5 Step 1; also `npm run lint` on the whole web package before handoff.
- [ ] **Step 2: Captures.** Anonymous `/discover` again at 1440, 1024 and 390 for regressions. For the builder, try `MT_SESSION=<live cookie> node capture-builder.mjs after-violet-builder-1440 /create/courses/<id>/builder 1440 900` from `.ui-audit-redesign/`. If sign-in returns 422, record that the authenticated capture was blocked and rely on the tests above; do not claim the builder was visually verified.
- [ ] **Step 3: Compare with the reference.** If the purple image is saved in `.ui-audit-redesign/`, list every difference (shades, spacing, tab behavior in Task 6, floating block bar color) and fix tokens or classes; otherwise state that the match is unverified against the image.
- [ ] **Step 4: Report** results, failures and anything skipped in `violet-report.md`, then summarize to the owner.
