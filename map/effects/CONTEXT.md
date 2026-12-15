# map/effects — change-impact index and outside-in consumers

This is a catalog, not a copy of waterfalls: if you are changing **X**, open the cards named
here and read their **Hits** / **Does not hit** plus the owning source. If this index and a card
disagree, fix the card. `path:line` citations live on the cards.

## If you are changing X, open these cards

| Changing | Open cards | Also check |
|---|---|---|
| `monolith/application/mytutoros/` backend or domain code | `objects/product/backend-api-worker.md`, `objects/product/platform-agent.md`, domain stubs (`auth`, `courses-learning`, `marketplace`, `memory-knowledge`, `jobs-worker`) | `processes/agent-turn.md`, `monolith/application/CONTEXT.md`, CI backend jobs, `check-pr` |
| `monolith/application/mytutoros/platform/agent/` | `objects/product/platform-agent.md`, `processes/agent-turn.md`, `objects/docs/agent-manifest.md` (stub) | regenerate/verify `agent/MANIFEST.md`; A2UI catalog pair if tools/catalog change |
| `monolith/application/platform_migrations/` | `objects/product/backend-api-worker.md`, `objects/operations/deploy-stack.md` | one Alembic head in CI/`check-pr`; migrations run forward in `deploy.sh` |
| `monolith/application/web/` | `objects/product/web-app.md`, `objects/operations/ci-workflows.md`, `processes/ci-checks.md`, `processes/agent-turn.md` | `npm run check`; generated contracts/tokens; desktop embeds production web build |
| `monolith/application/tests/` | `monolith/application/tests/CONTEXT.md`, `objects/operations/pre-merge-gate.md`, `objects/operations/ci-workflows.md` | path guards read configs/Docker/compose/nested workflows; nightly whole tree report-only |
| `monolith/application` packaging roots (`pyproject.toml`, `Dockerfile*`, compose, `requirements/`, `scripts/`) | `objects/product/monolith-application.md`, `objects/operations/deploy-stack.md`, `objects/product/desktop-app.md` | `Dockerfile.api` COPY roots, desktop `APP_PATHS`, packaging tests, dependency audit |
| `monolith/runtime/` | `objects/operations/local-runtime.md`, `objects/operations/pre-merge-gate.md`, `processes/local-stack-start.md`, `processes/pre-merge-gate.md` | `mtos.tests.ps1`, `check-pr-decisions.tests.ps1`, runtime README, no printed `platform.env` values |
| `monolith/deploy/` | `objects/operations/deploy-stack.md`, `objects/operations/ci-workflows.md`, `processes/image-release.md`, `objects/product/landing-site.md` | manual `deploy-checks.yml`, `ci.yml` images job, Caddy bind mount `../../landing`, `IMAGES.md` digests |
| `monolith/relay/` | `objects/product/mail-relay.md` | `python -m pytest` in `monolith/relay`; no root CI job today (gap) |
| `desktop/` | `objects/product/desktop-app.md`, `objects/operations/desktop-release.md`, `processes/desktop-release.md`, `objects/product/web-app.md` | desktop Node/Python suites, `prepare-runtime` import check in `check-pr`, update feed repo, `THIRD_PARTY_NOTICES.md` |
| `landing/` | `objects/product/landing-site.md`, `objects/operations/deploy-stack.md` | CSP/copy checklist, Caddy mount, `check-pr` treats it static |
| `agent/` or `agent/tools/manifest.py` | `objects/docs/agent-manifest.md` (stub), `agent/CONTEXT.md` | regenerate `agent/MANIFEST.md` then `python -m pytest -q agent/tests/test_manifest.py`; legacy `deploy/selfhost` entry stays until later archive phase |
| `docs/` | `docs/CONTEXT.md`, `objects/docs/docs-shelves.md` (stub), `objects/docs/contracts-and-catalog.md` (stub) | links gate; A2UI catalog pair; manifest includes selected docs paths; `check-pr` decision test fixtures |
| `.github/` | `objects/operations/ci-workflows.md`, `processes/ci-checks.md`, `objects/operations/pre-merge-gate.md` | keep `check-pr-decisions.ps1` classification and tests in sync; audit allowlists |
| `AGENTS.md`, `map/` | `map/AGENTS.md`, `map/CONTEXT.md`, `map/objects/CONTEXT.md` | map links/index CI step; one routing row from root `AGENTS.md` |
| `_archive/` | `_archive/README.md` | dead material only; `links.py` skips it; never delete; not a place for private `/archive/` Context Rail state |

## Known outside-in consumers

These point into the tree from outside it (system-map step 4). Record new ones on the card they
land on when the owner names them:

- **GitHub Actions** checks out the repo root and runs `.github/workflows/ci.yml` plus manual
  workflows; paths are repo-root relative.
- **Desktop update client** (`desktop/config/update.json`, `desktop/electron-builder.yml:34-40`)
  reads the external releases repository `nguyenhoanhson797/my-tutor-os-releases`; the installed
  app's data folder lives outside the repo (`%LOCALAPPDATA%\MyTutorOS\...`).
- **Desktop release publisher** (`desktop/scripts/release.ps1`) uploads installer, `latest.yml`,
  blockmap and `SHA256SUMS.txt` to that releases repository only with `-Publish`.
- **Local pre-merge gate** (`monolith/runtime/check-pr.ps1`) uses `D:/temp/pr-check` worktree and
  an ignored portable Node under `monolith/runtime/tools` read from the main checkout; it
  assumes commands are run from a checkout of this repo.
- **Owner / other checkouts**: any external script, scheduled job or local shell hardcoding
  absolute paths into this tree is not visible here; ask the owner and add it to the affected
  card.
