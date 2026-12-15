# monolith/application/web — web app contract

**Job:** Next.js app for the product UI: routes in `app/`, feature code in `features/`, shared
kit/design/contracts in `shared/` and `contracts/`, generated token/contract outputs, and the
web check scripts under `scripts/`.

## Inputs

- `monolith/application/web/package.json`
- `monolith/application/web/contracts/README.md`
- `monolith/application/web/DESIGN_SYSTEM.md`
- `monolith/application/web/next.config.js`
- `monolith/application/web/vitest.config.mts`
- `monolith/application/web/scripts`

## Rules

- Generated contracts in `contracts/schema/` and `contracts/generated/` are never hand-edited;
  refresh from the backend contract per `contracts/README.md` and run `npm run contracts:check`.
- Design values come from the generated token pipeline (`DESIGN_SYSTEM.md`); the app version is
  read from `../mytutoros/__version__.py` at build time (`next.config.js:115-125`).
- `web/` is excluded from the agent exam manifest on purpose; it still embeds the product
  agent's UI (`features/tutor/`, `features/settings/`, activity/SSE clients).
- Web scripts also write/read outside `web/`: `export-a2ui-catalog.mjs` syncs
  `docs/contracts/a2ui-standard-catalog.json` with the backend copy; `a2ui-lab-check.mjs` writes
  `docs/evidence/a2ui-lab`; `sync-logo-assets.mjs` reads `../assets/figs/logo`.

## Check

From `monolith/application/web`: `npm run check` — design tokens, contracts, architecture,
feature boundaries, file size, typecheck, node and unit tests, lint, i18n, Next build and route
budgets (`package.json:19-20`). Faster loop: `npm run check:fast`. CI job `web` runs
`npm run check` on every pull request.
