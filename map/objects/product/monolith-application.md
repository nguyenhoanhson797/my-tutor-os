---
type: object
cluster: product
universe: live
status: verified
title: monolith/application
description: Product workspace: FastAPI backend, agent, worker, CLI, Next.js web, migrations and tests.
entity: monolith/application/pyproject.toml
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# monolith/application

The shipped MyTutorOS product workspace: FastAPI API, platform agent and worker (`mytutoros/`), CLI (`mytutoros_cli/`), Next.js web app (`web/`), Alembic migrations (`platform_migrations/`), pytest suite and upstream packaging/assets.

## Why this shape

One buildable Python distribution plus a sibling web app. The production API image and the desktop runtime copy a fixed set of package roots, and CI, `check-pr`, Docker/compose and path-based tests hardcode these paths. Moving them would touch hundreds of referrers for no orientation gain, so the paths are frozen and the area contract explains the jobs instead.

## Shape

- Distribution `mytutoros`; setuptools finds `mytutoros*` and `mytutoros_cli*`; pytest roots are `tests` and `mytutoros/learning/tests` with `pythonpath = ["."]` (`monolith/application/pyproject.toml:9`, `:100-102`, `:278-280`).
- Composition root for both API and worker is `mytutoros/app/platform_agent.py`: `create_app` (`:44-48`) and `worker_main` (`:51-54`) inject the platform gateway.
- Web app is a separate Next.js package under `web/` (see `web-app`); migrations are one Alembic chain in `platform_migrations/`; tests are in `tests/` (see tests contract).
- The API image copies only runtime roots (`monolith/deploy/Dockerfile.api:26-37`); desktop staging copies the same app roots (`desktop/scripts/prepare-runtime.mjs:99`).
- Legacy leftovers inside the product: `mytutoros/agents/` (older capability pipelines, not used by the platform agent) and upstream single-image packaging files still guarded by tests.

Citations: `monolith/application/pyproject.toml:9`, `monolith/application/pyproject.toml:100-102`, `monolith/application/pyproject.toml:278-280`, `monolith/application/mytutoros/app/platform_agent.py:44-54`, `monolith/deploy/Dockerfile.api:26-37`, `desktop/scripts/prepare-runtime.mjs:99`

## Connected to

- **owns:** `backend-api-worker`, `platform-agent`, `web-app`, the pytest suite and `platform_migrations/`
- **owned-by:** repository root (frozen product path)
- **joins:** `deploy-stack` (Docker build context `../application`), `desktop-app` (stages app roots), `agent/` (manifest cites agent-related paths), `web-app` contracts
- **looks-like-but-is-not:** root `agent/` (agent exam/map folder, not product code); `_archive/monolith/application/artifacts` (archived dead preview material, not product source)

## If you change this

- **Hits:** `web/contracts/` regeneration when backend wire contracts change; Alembic single-head check for `platform_migrations/`; `monolith/deploy/Dockerfile.api` COPY list and desktop `APP_PATHS` if package roots change; `agent/tools/manifest.py` + generated `agent/MANIFEST.md` for agent-related paths; CI lint/pytest paths and `check-pr` path classification; packaging tests.
- **Does not hit:** root `map/` cards unless a noun's source path or waterfall changes; `landing/`; `monolith/relay/`; archived `_archive/deploy/`.

## Surfaces

| Surface | Role |
|---|---|
| API and worker processes | run the backend |
| `web/` and `desktop/` | call the API; desktop stages the app roots |
| CI, `check-pr`, Dockerfiles, compose | read paths (hardcoded referrers) |
| pytest suite and packaging guards | verify product and packaging contracts |

## See

- Source: `monolith/application/pyproject.toml`
- Contract: `monolith/application/CONTEXT.md`
- API entry: `monolith/application/mytutoros/app/platform_agent.py`
