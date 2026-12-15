# monolith/deploy — production stack contract

**Job:** Production deployment files: Dockerfiles, Compose variants (`prod`, `managed`,
`market`, `rehearsal`, `agent.local`), Caddyfile, deploy/backup/watchdog scripts, bootstrap
and pinned image digests (`IMAGES.md`).

## Inputs

- `monolith/deploy/compose.prod.yaml`
- `monolith/deploy/compose.managed.yaml`
- `monolith/deploy/compose.market.yaml`
- `monolith/deploy/Dockerfile.api`
- `monolith/deploy/Dockerfile.web`
- `monolith/deploy/Caddyfile`
- `monolith/deploy/IMAGES.md`
- `monolith/deploy/scripts`
- `.github/workflows/deploy-checks.yml`

## Rules

- These paths and their relative layout are frozen: Compose builds from `../application` and
  `../deploy/Dockerfile.*`, Caddy bind-mounts `../../landing` (`compose.prod.yaml:41,65-66`),
  and deploy scripts assume this layout.
- The cloud stack is API-only since 2026-12-03 (`IMAGES.md:7-10`): `compose.prod.yaml` has no
  web service; `Dockerfile.web` stays because the desktop embeds that build. Do not re-add a
  web container to prod without the owner.
- Base images are pinned by digest; record changes in `IMAGES.md`.
- `deploy.sh <tag>` checks out a tag, builds `my-tutor-os-prod/app:${APP_TAG}`, starts data
  services, runs forward-only migrations and health checks; rollback re-deploys the previous tag.
- Legacy root `deploy/` is a different, dead tree; do not archive it in this change.

## Check

Workflow `deploy-checks.yml` (manual `workflow_dispatch`): shellcheck deploy scripts, watchdog
unit/install tests, `docker compose -f monolith/deploy/compose.prod.yaml config -q`, Caddyfile
validate. `ci.yml` job `images` builds both Dockerfiles on tags/dispatch. Run locally with the
same commands or `gh workflow run deploy-checks.yml --ref <branch>`.
