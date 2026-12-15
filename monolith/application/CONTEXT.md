# monolith/application — product workspace contract

**Job:** The shipped MyTutorOS product: FastAPI API, platform agent and worker (`mytutoros/`),
CLI (`mytutoros_cli/`), Next.js web app (`web/`), Alembic migrations (`platform_migrations/`),
pytest suite (`tests/`), upstream packaging, assets, scripts and operator docs.

## Inputs

- `monolith/application/pyproject.toml`
- `monolith/application/mytutoros/app/platform_agent.py`
- `monolith/application/web/package.json`
- `monolith/application/platform_migrations`
- `monolith/application/tests`
- `monolith/deploy/Dockerfile.api`
- `.github/workflows/ci.yml`

## Rules

- These paths are frozen. CI, `check-pr`, Dockerfiles, compose contexts, desktop staging
  (`desktop/scripts/prepare-runtime.mjs`), path-based pytest guards and `agent/tools/manifest.py`
  hardcode them; move a path only with every referrer updated in the same change.
- `mytutoros/platform/agent/` is the live product agent; `mytutoros/agents/` is legacy
  capability code the platform agent does not use.
- Schema changes are Alembic revisions in `platform_migrations/`; history must have exactly one
  head. `docs/contracts/a2ui-standard-catalog.json` and
  `mytutoros/platform/agent/a2ui-standard-catalog.json` are a synced pair
  (`web/scripts/export-a2ui-catalog.mjs`); never edit one only.
- Never commit secrets or `.env` files; `platform.env` values are never printed.
- The API image copies a fixed root set (`monolith/deploy/Dockerfile.api:31-37`); package-root
  changes hit that list and desktop `APP_PATHS`.

## Check

CI (`ci.yml`) runs `ruff check` and `ruff format --check` on backend paths, `alembic heads`
(one head), `python -m pytest -q agent/tests/test_manifest.py`, and pytest on
`monolith/application/tests/{platform,api,core,i18n}`; web runs `npm run check` in `web/`.
Local pre-merge: `pwsh monolith/runtime/mtos.ps1 check-pr <PR>`.
