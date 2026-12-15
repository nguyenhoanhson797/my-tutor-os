---
type: object
cluster: operations
universe: live
status: verified
title: deploy stack
description: Production Compose/Caddy/Dockerfiles/scripts in monolith/deploy; cloud is API-only and paths are layout-coupled.
entity: monolith/deploy/compose.prod.yaml
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# Deploy stack

The production deployment files in `monolith/deploy/`: `compose.prod.yaml` (Caddy + API + data services), `compose.managed.yaml` / `compose.market.yaml` / `compose.rehearsal.yaml` / `compose.agent.local.yaml`, `Dockerfile.api`, `Dockerfile.web`, `Caddyfile`, deploy/backup/watchdog/bootstrap scripts, profiles and `IMAGES.md`.

## Why this shape

A single Linux server stack where only Caddy publishes host ports (80/443); the API image runs one uvicorn worker and serves the API/worker; Caddy terminates TLS, serves the API and the static landing page from the repo's `landing/` directory. Compose builds use relative contexts (`../application`, `../deploy/Dockerfile.*`) and `../../landing`, so the `monolith/application`, `monolith/deploy` and `landing` layout is load-bearing. Since 2026-12-03 the cloud is API-only (`monolith/deploy/IMAGES.md:7-10`): `compose.prod.yaml` has no web service; `Dockerfile.web` stays because the desktop embeds that build. Base images are digest-pinned and recorded in `IMAGES.md`. `deploy.sh <tag>` checks out the tag, builds `my-tutor-os-prod/app:${APP_TAG}`, starts data services, runs forward-only migrations and health checks; rollback re-deploys the previous tag.

## Shape

- `monolith/deploy/compose.prod.yaml:1-41`: project name `my-tutor-os-prod` (`:10`), only caddy publishes 80/443 (`:25-33`), Caddy mounts `./Caddyfile` and `../../landing:/srv/landing:ro` (`:38-41`).
- `monolith/deploy/compose.prod.yaml:58-78`: cloud API-only comment (`:58-60`); API build context `../application` + dockerfile `../deploy/Dockerfile.api` (`:64-67`); uvicorn `mytutoros.app.platform_agent:create_app --factory` single worker (`:69-78`).
- `monolith/deploy/Dockerfile.api:12` pinned python base; `:26-37` COPY roots; `:56` CMD API; `monolith/deploy/Dockerfile.web:13-36` node build copies `web/` + `mytutoros/__version__.py`; `:57` CMD node server. `monolith/deploy/Caddyfile:87-109` landing host block serves `/srv/landing`.
- `monolith/deploy/scripts/deploy.sh:1-10` order/tag usage; `:84-101` sets `APP_TAG`, checks compose config, checks out tag, builds `api minio`; `monolith/deploy/IMAGES.md:1-10` digest policy and API-only note; `rehearsal-checklist.md` and `free-tier-bootstrap/` cover rehearsal/free-tier.

Citations: `monolith/deploy/compose.prod.yaml:10`, `monolith/deploy/compose.prod.yaml:25-41`, `monolith/deploy/compose.prod.yaml:58-78`, `monolith/deploy/Dockerfile.api:12`, `monolith/deploy/Dockerfile.api:26-37`, `monolith/deploy/Dockerfile.api:56`, `monolith/deploy/Dockerfile.web:13-36`, `monolith/deploy/Caddyfile:87-109`, `monolith/deploy/scripts/deploy.sh:84-101`, `monolith/deploy/IMAGES.md:1-10`

## Connected to

- **owns:** production Compose variants, production Dockerfiles, Caddy config, deploy/backup/watchdog/bootstrap scripts, image digest register
- **owned-by:** repository root (factory, frozen path)
- **joins:** `monolith-application` (build context), `web-app` (`Dockerfile.web` kept for desktop), `landing-site` (Caddy bind mount), `ci-workflows` (`images` build-only job, manual `deploy-checks.yml`), `desktop-app` (web build), processes `image-release`
- **looks-like-but-is-not:** archived `_archive/deploy/` (dead legacy root `deploy/` self-host/device files for removed child repos); `monolith/runtime/` local dev Compose (my-tutor-os-local project, dev ports); desktop's private local runtime

## If you change this

- **Hits:** manual `deploy-checks.yml` (shellcheck, watchdog tests, compose config, Caddy validate); `ci.yml` images job builds both Dockerfiles on tags/dispatch; `deploy.sh` and `IMAGES.md`; relative layout changes if monolith/application or landing paths move; `landing/` changes served through Caddy mount; product `Dockerfile.api` COPY roots and desktop `APP_PATHS` must stay aligned if app roots change.
- **Does not hit:** local developer stack (`monolith/runtime/compose.yaml`); archived `_archive/deploy/`; desktop update feed/packaging; `monolith/relay/` image (separate Dockerfile).

## Surfaces

| Surface | Role |
|---|---|
| ops operator on Linux server | runs `deploy.sh <tag>`, backup/watchdog scripts |
| Caddy | terminates TLS, proxies API, serves landing |
| API container (+ worker command) | runs production API/worker |
| GitHub Actions | build-verification (`ci.yml` images) + manual deploy checks |

## See

- Source: `monolith/deploy/compose.prod.yaml`
- Contract: `monolith/deploy/CONTEXT.md`
- Digest register: `monolith/deploy/IMAGES.md`
