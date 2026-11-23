# Agent instructions — web app

Read `DESIGN_SYSTEM.md` before changing UI. It is the token, theme and component
contract; this file is the workflow around it.

## Hard rules

1. **One import surface.** `antd` and `@ant-design/x` are import-restricted. New
   code uses `@/shared/ui` only; the compatibility exports in `@/shared/ui/antd`
   are a closed migration surface and must not gain new importers.
   Need a missing primitive? Add it to `shared/ui`, export it from
   `shared/ui/index.ts`, register it in `shared/ui/registry.ts`, show it at
   `/design`.
2. **No design values in feature code.** No raw hex/rgb, no arbitrary
   `text-[NNpx]`, no `dark:` utilities. Use generated utilities and token
   variables. Theme colours and shape live in `shared/design/themes/*.theme.json`
   (the emitters are `shared/design/source/*.mjs`); change them and run
   `npm run tokens:build` when a value is genuinely missing.
3. **Never edit generated files.** `shared/design/generated/**`,
   `contracts/**` generated output, and `.next/**` are build artifacts.
   `npm run tokens:check` / `npm run contracts:check` must stay green.
4. **Respect the layering.** `shared/**` must not import `app/`, `features/`,
   `context/`, `hooks/` or `lib/` app state (dependency-cruiser enforces this).
   Feature-to-feature imports are a smell; put shared logic in `shared/`.
5. **Shells own scrolling.** `html`/`body` are `overflow: hidden`. Every page
   lives inside the one `AppShell`; the shell's `main` is `h-dvh` /
   `overflow-y-auto`. Do not add a second page-level scroll container.
6. **One navigation model, compiled.** The rail renders `railFromContext()` —
   modes and sections from `GET /api/v1/ui/context` — never a hard-coded list,
   and never a role→capability map client-side. Absent modes are absent, not
   disabled. Route prefixes per mode live in `features/app-shell/nav.ts`.
7. **All UI copy goes through `t()`.** Add every new key to all seven locales in
   `locales/{en,zh,de,fr,pl,uk,vi}/app.json` and run `npm run i18n:check`
   (parity + literal-text audit). English values are the key text.
8. **Real data only.** No LumaLearn strings, invented courses/prices/ratings,
   fake counts or dead controls. Omit a field the data does not have, or use an
   honest substitute/empty state. Unsupported actions are hidden, not stubbed.
9. **Presentational migration only.** Do not change fetch, draft, autosave,
   CSRF, enrollment or DnD behavior while restyling. If a surface needs new
   behavior, stop at the shell/kit boundary and report it.
10. **Accessibility is not optional.** Every control keeps its accessible name,
    icon-only buttons get a label, focus stays visible, and contrast comes from
    token pairs.

## Mockup contract

The references are `assets/mockups/01-learner-dashboard.png`,
`02-course-lesson-editor.png`, `03-course-marketplace.png` (see
`docs/16_REFERENCE_MOCKUPS.md`). Take composition, spacing rhythm, type scale
and component recipes from them — not their brand, synthetic content or
wireframe notation. The acceptance bar is landmark geometry (sidebar 240,
topbar 64, rail 320, builder 260/760/320, 4-up market grid at 1440) within 2 px,
plus side-by-side screenshots, not a blind pixel diff.

## Verification

Heavy jobs run one at a time, in the foreground, with the output kept as
evidence. A typical change:

```bash
npm run typecheck
npx eslint <changed files>          # full `npm run lint` before handoff
npx vitest run <affected spec> --maxWorkers=2 --testTimeout=30000
npm run tokens:check
npm run architecture:check
npm run i18n:check
```

Before handoff run `npm run check:fast` (tokens, contracts, architecture,
typecheck, node tests, full vitest, lint, i18n). `npm run build` needs a free
`.next`; if a dev server owns it, build to an isolated directory with
`MYTUTOROS_NEXT_DIST_DIR=.next-prod npm run build` and delete it afterwards.
Restore `web/tsconfig.json` and `web/next-env.d.ts` if a dev server rewrote them.

Screenshots: use the Playwright captures in `.ui-audit-redesign/` (never the
other workstream's `.ui-audit/`). Capture servers must run on an API-allowed
origin (`:3300`/`:3200`), at 1440/1024/390, with `nextjs-portal` hidden.

## Workspace etiquette

- This tree is shared with another workstream. Never reset, stash or commit
  their uncommitted edits; never write into `.ui-audit/`. New evidence goes to
  `.ui-audit-redesign/`.
- Do not commit or push unless the user asks. When asked: commit inside the
  `application` submodule first, then the root pointer, and resync the shared
  index afterwards.
- Secrets live outside the repository. Never print tokens, cookies or `.env`
  contents in logs or reports.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
