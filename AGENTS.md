# Working on MyTutorOS

This guide is for people and coding agents who change the code. The product is in
`monolith/application/`; the rest of the repository is tooling, docs, deployment and history.

## What the product is

`monolith/application/` runs as four cooperating parts:

- **API**: FastAPI, in `mytutoros/`. The composition root is
  `mytutoros/app/platform_agent.py`; platform code (courses, paths, mastery, jobs and so on) is
  under `mytutoros/platform/`.
- **Agent**: the tutor agent, part of the backend in `mytutoros/platform/agent/`. The API and the
  worker both use it.
- **Worker**: a background process for jobs, composed from the same backend code.
- **Web**: a Next.js app in `monolith/application/web/`.

The database is PostgreSQL, with Alembic migrations in `monolith/application/platform_migrations/`.
`desktop/` is a Windows shell that runs the same monolith on one machine with its own ports and
database. `monolith/deploy/` holds the production stack.

## Run it locally

Use PowerShell 7 with Docker running, from the repository root:

```powershell
pwsh monolith/runtime/mtos.ps1 start     # Docker dependencies, migrations, API, worker, web
pwsh monolith/runtime/mtos.ps1 status    # ports, and which platform.env names are missing
pwsh monolith/runtime/mtos.ps1 restart   # reload the API and worker after backend changes
pwsh monolith/runtime/mtos.ps1 stop
```

`start` leaves running processes alone, so run `restart` after you change backend code. First-time
setup, ports, `platform.env` and logs are in [`monolith/runtime/README.md`](monolith/runtime/README.md).

## Contribute

1. Branch from `main`. Name the branch for what changes, for example `fix/quiz-card-reload`.
2. Keep one concern per commit. Write the commit message in the imperative mood and say why.
3. Open a pull request against `main`.
4. The checks in [`.github/workflows/ci.yml`](.github/workflows/ci.yml) run on every pull request
   and must pass before the change merges:
   - **Backend platform tests**: ruff lint, `alembic heads` (exactly one head), the agent manifest
     check, and the platform pytest suite against PostgreSQL and Redis.
   - **Web checks**: `npm run check` in `monolith/application/web` (design tokens, contracts,
     architecture and boundaries, file size, typecheck, unit and node tests, lint, i18n, build and
     route budgets).
   - **Desktop tests**: the desktop Node suite and its Python unit tests.
5. Never commit secrets, `.env` files, or local runtime state (`monolith/data/`,
   `monolith/runtime/state/`, logs). The ignore rules cover them; keep it that way.

## Conventions

- Python: `ruff` for lint and format. Schema changes are Alembic revisions, and the history must have
  exactly one head.
- Web: `npm run check` before you push.
- Security problems are reported privately, not in an issue or a pull request. See
  [SECURITY.md](SECURITY.md).

## Licence

The code is licensed under the Apache License 2.0 ([LICENSE](LICENSE)). Third-party components and
their licences are in [`monolith/application/THIRD_PARTY_NOTICES.md`](monolith/application/THIRD_PARTY_NOTICES.md).
Some of them are AGPL-3.0 (PyMuPDF, MinIO as the object store), so read that file before you
distribute a build.
