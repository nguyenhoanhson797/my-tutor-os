---
type: object
cluster: product
universe: live
status: verified
title: web app
description: Next.js application in monolith/application/web: routes, features, shared UI, generated contracts and check gate.
entity: monolith/application/web/package.json
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# Web app

The Next.js app under `monolith/application/web/` (package name `opentutor-web`): learner, studio, marketplace, settings and agent UI served in the browser and embedded into the desktop runtime build.

## Why this shape

Routes live in `app/` by route group, domain UI in `features/`, reusable kit/design/blocks/api in `shared/`, generated wire contracts in `contracts/`. The app reads the Python package version from `../mytutoros/__version__.py` at build time, and the single `npm run check` gate runs token, contract, architecture, size, typecheck, test, lint, i18n, build and route-budget checks. Generated contract/token outputs are never hand-edited.

## Shape

- `monolith/application/web/package.json:5-36` defines scripts; `check:fast` runs tokens/contracts/architecture/boundaries/size/typecheck/node+unit tests/lint/i18n (`:19`); `check` adds `build` + `perf:check` (`:20`).
- Build-time version comes from `../mytutoros/__version__.py` (`monolith/application/web/next.config.js:115-125`).
- `monolith/application/web/contracts/README.md:1-15`: backend owns the wire contract; `schema/` and `generated/` are not hand-edited; refresh with backend export then `npm run contracts:generate`; CI checks drift via `contracts:check`.
- `monolith/application/web/DESIGN_SYSTEM.md:1-4` — one token source and one wrapper kit; feature code never owns design values.
- Scripts that cross the web boundary: `monolith/application/web/scripts/export-a2ui-catalog.mjs:26-31` syncs `docs/contracts/a2ui-standard-catalog.json` with the backend copy; `monolith/application/web/scripts/a2ui-lab-check.mjs:20` writes `docs/evidence/a2ui-lab`; `monolith/application/web/scripts/sync-logo-assets.mjs:10` reads `../assets/figs/logo`.

Citations: `monolith/application/web/package.json:19-20`, `monolith/application/web/next.config.js:115-125`, `monolith/application/web/contracts/README.md:1-15`, `monolith/application/web/DESIGN_SYSTEM.md:1-4`, `monolith/application/web/scripts/export-a2ui-catalog.mjs:26-31`, `monolith/application/web/scripts/a2ui-lab-check.mjs:20`, `monolith/application/web/scripts/sync-logo-assets.mjs:10`

## Connected to

- **owns:** all product browser UI; no API server code
- **owned-by:** `monolith-application`
- **joins:** `backend-api-worker` (HTTP/SSE API), `platform-agent` (agent UI/SSE), `desktop-app` (production web build staged into the runtime), `contracts-and-catalog` docs stub, `landing-site` (intentional token/brand copies)
- **looks-like-but-is-not:** `landing/` static site (no build/JS; copies tokens/brand/fonts); `docs/design/`; `web/features/design/` is the in-product design override UI

## If you change this

- **Hits:** `npm run check` (contracts, tokens, architecture/boundaries, size, typecheck, tests, lint, i18n, Next build, route budgets); CI job `web`; `check-pr` fast/full web steps; backend wire-contract changes require refreshing generated contracts (`monolith/application/web/contracts/README.md:6-15`); A2UI catalog pair and `docs/evidence/a2ui-lab` via scripts; desktop production web build in `prepare-runtime`; `docs/design/81-a2ui-threat-review.md` is cited by web A2UI code/tests.
- **Does not hit:** `landing/` deployment (only token/brand copies), `monolith/relay/`, backend runtime unless API contracts change, map index generation.

## Surfaces

| Surface | Role |
|---|---|
| learners, creators, admins | browser / desktop UI |
| backend API | HTTP + SSE reads/writes |
| CI `web` job and `check-pr` | run the web gate |
| desktop `prepare-runtime` | builds/embeds production web output |

## See

- Source: `monolith/application/web/package.json`
- Contract: `monolith/application/web/CONTEXT.md`
- Design rules: `monolith/application/web/DESIGN_SYSTEM.md`
