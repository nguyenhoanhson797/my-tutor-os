---
type: process
status: verified
title: image-release
description: Tag or dispatch builds production Docker images; published deploy uses compose/deploy.sh tag flow.
consumes: ["../objects/product/monolith-application.md", "../objects/operations/deploy-stack.md", "../objects/operations/ci-workflows.md"]
produces: []
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# image-release

Building the production container images from `monolith/deploy/Dockerfile.api` and `monolith/deploy/Dockerfile.web`, plus the tag/deploy path that turns a release tag into the running `my-tutor-os-prod` stack.

## Input → Movement → Output

The input is a repository commit on a `v*` tag or a manual `workflow_dispatch` (CI build verification), or a release tag deployed on the server via `monolith/deploy/scripts/deploy.sh <tag>`. The movement builds the API/worker image and web image with pinned base digests and copies only fixed product roots (`ci.yml` images job does plain untagged builds; the server path builds/tags via Compose with `APP_TAG`). The output is build-verified images on CI, or tagged `my-tutor-os-prod/app:<tag>` (and minio) images deployed by the server stack; the nested GHCR publish workflow is dormant and must not be treated as a release path.

## Why this shape

CI's `images` job is build verification only: `docker build` without `-t`, tag or push, because `Dockerfile.api`/`Dockerfile.web` COPY roots and package install must be proven reproducible on every tag/dispatch; the production tag namespace belongs to the `monolith/deploy` Compose path (`IMAGES.md`). Cloud is API-only since 2026-12-03; `Dockerfile.web` stays for the desktop embeds build. The nested `monolith/application/.github/workflows/docker-release.yml` is explicitly dormant/not registered (upstream GHCR namespace this repo cannot write); the repo publishes no images from GitHub Actions. Base images are pinned by digest and recorded in `IMAGES.md`.

## Steps

1. CI build verification triggers only on `workflow_dispatch` or tag refs: `.github/workflows/ci.yml:566-579`.
2. Build API/worker image: `docker build -f monolith/deploy/Dockerfile.api monolith/application` (`.github/workflows/ci.yml:575-576`); Dockerfile copies locked requirements and fixed product roots (`monolith/deploy/Dockerfile.api:12`, `:26-37`), CMD uvicorn factory (`:56`).
3. Build web image: `docker build -f monolith/deploy/Dockerfile.web monolith/application` (`.github/workflows/ci.yml:578-579`); Dockerfile copies `web/` and `mytutoros/__version__.py` (`monolith/deploy/Dockerfile.web:31-36`), runtime CMD node (`:57`).
4. Production deploy path: `monolith/deploy/scripts/deploy.sh <tag>` checks out the tag, sets `APP_TAG`, validates compose config, builds `api minio` and runs the stack (`monolith/deploy/scripts/deploy.sh:1-10`, `:84-101`); compose builds context `../application` with `../deploy/Dockerfile.api` (`monolith/deploy/compose.prod.yaml:64-67`); cloud is API-only and `Dockerfile.web` remains for desktop (`monolith/deploy/IMAGES.md:7-10`).
5. Dormant nested workflow is not a publish path: `monolith/application/.github/workflows/docker-release.yml:3-18` (not registered; upstream GHCR namespace cannot be written); its tag guard is tested by `monolith/application/tests/test_release_workflow_guards.py:13-22`.

Citations: `.github/workflows/ci.yml:566-579`, `monolith/deploy/Dockerfile.api:12-56`, `monolith/deploy/Dockerfile.web:13-57`, `monolith/deploy/compose.prod.yaml:58-78`, `monolith/deploy/scripts/deploy.sh:84-101`, `monolith/deploy/IMAGES.md:1-10`, `monolith/application/.github/workflows/docker-release.yml:3-18`

## If you change this

- **Hits:** Dockerfile/compose changes -> `ci.yml` images job, manual `deploy-checks.yml`, `deploy.sh`, `IMAGES.md`; product root changes -> Dockerfile COPY lists; manual `deploy-checks.yml` validates shell/compose/Caddy only (does not build images); nested docker-release guard tests.
- **Does not hit:** desktop installer/update feed (separate `desktop-release` process); `landing/` (served by Caddy mount, not an image); local runtime compose; GitHub Actions never pushes these images.

## Surfaces

| Surface | Role |
|---|---|
| GitHub tag/dispatch | triggers CI build-verification job |
| server operator | runs `deploy.sh <tag>` to build/tag/deploy Compose images |
| `monolith/deploy` | owns Dockerfiles, compose, digest register |

## See

- Objects: [`deploy-stack`](../objects/operations/deploy-stack.md), [`monolith-application`](../objects/product/monolith-application.md), [`ci-workflows`](../objects/operations/ci-workflows.md)
- Source: `.github/workflows/ci.yml`
- Deploy: `monolith/deploy/scripts/deploy.sh`
