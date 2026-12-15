---
type: object
cluster: product
universe: live
status: verified
title: desktop app
description: Windows Electron shell that runs the monolith locally with its own ports, data home and updater.
entity: desktop/package.json
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# Desktop app

The Windows Electron app (`mytutoros-monolith-desktop`, product name MyTutorOS) in `desktop/`: runs the monolith API, worker, web build and embedded PostgreSQL on one machine with its own ports, data folder and self-updater. It is not a dev stack.

## Why this shape

The app ships a pre-staged `runtime.7z` and extracts it on first start into `%LOCALAPPDATA%\MyTutorOS\runtime\<sha256>`, keeping user data outside the install folder. `src/` is the Electron main/renderer/updater code, `python/` the local helper entry points, `scripts/` the runtime staging, release and check tooling. Staging `prepare-runtime.mjs` mirrors the API image's package roots (`APP_PATHS`) and builds the production web app; updates come only from the public releases feed, and only installed builds self-update.

## Shape

- `desktop/package.json:2-29`: name/productName, main `src/main.js`, scripts `test` (`node --test tests/*.test.js`), `test:python` (`python -m unittest discover -s python/tests -t python`), `prepare-runtime`, `dist`, `feed`.
- `desktop/scripts/prepare-runtime.mjs:62-66` resolves desktop/repo/monolith/app roots; `:99` `APP_PATHS = ["mytutoros","mytutoros_cli","platform_migrations","packages","alembic.ini","pyproject.toml"]`; `:71` desktop lock file; MSVC runtime pinned at `:89-97`.
- `desktop/electron-builder.yml:13-27` packages `src/`, `config/`, `assets/` and adds staged `runtime` as extraResources; `:34-40` publishes/updates from the public releases repo feed. Default feed also in `desktop/config/update.json`.
- `desktop/src/main.js:438-465` starts the local runtime; `:719-735` ensures runtime and registers updater; `:766-778` resolves/validates the feed URL. `desktop/README.md:161-179` describes the runtime archive/import guarantees; `:215-247` update check; `:245-258` release commands.

Citations: `desktop/package.json:2-19`, `desktop/scripts/prepare-runtime.mjs:62-66`, `desktop/scripts/prepare-runtime.mjs:99`, `desktop/electron-builder.yml:13-40`, `desktop/src/main.js:438-465`, `desktop/src/main.js:766-778`, `desktop/README.md:161-179`

## Connected to

- **owns:** desktop shell, local runtime staging, updater, desktop tests
- **owned-by:** repository root (product, frozen path)
- **joins:** `monolith-application` (stages `APP_PATHS`), `web-app` (production web build), `mail-relay` (identity mail delivery), `desktop-release` object/process (packaging + feed)
- **looks-like-but-is-not:** `monolith/runtime/` local developer stack (desktop runs its own private runtime on separate ports); the removed legacy Electron build for child repos

## If you change this

- **Hits:** desktop Node/Python suites in CI job `desktop`; `check-pr` desktop steps (`prepare-runtime` import check + Node suite) and path classification; if `APP_PATHS` or app roots change, align `monolith/deploy/Dockerfile.api` COPY list and staging; `desktop/tests/notices.test.js` reads `monolith/application/THIRD_PARTY_NOTICES.md`; `desktop-release` build/feed; `desktop/package.json` version is edited by `release.ps1` during a release.
- **Does not hit:** `monolith/deploy/` production containers (except `Dockerfile.web` is kept for the desktop web build per `monolith/deploy/IMAGES.md:7-10`), `landing/`, `monolith/runtime/` local stack.

## Surfaces

| Surface | Role |
|---|---|
| Windows end user | runs app, local services, backups and updates |
| external releases repo | serves installer + `latest.yml` feed |
| `monolith/relay/` | receives identity mail requests |
| CI `desktop` job + `check-pr` | verify Node/Python suites and staging parse |

## See

- Source: `desktop/package.json`
- Contract: `desktop/CONTEXT.md`
- Detail: `desktop/README.md`
