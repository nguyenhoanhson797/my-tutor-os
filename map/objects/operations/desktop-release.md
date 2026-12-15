---
type: object
cluster: operations
universe: live
status: verified
title: desktop release
description: Desktop packaging config, NSIS installer output, checksums and external update feed configuration.
entity: desktop/electron-builder.yml
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# Desktop release

The desktop release artifact/config noun: `electron-builder.yml` packaging definition (NSIS installer, app files, staged `runtime` extraResources, generic update feed), the update feed default in `desktop/config/update.json`, and the release output contract (installer, `latest.yml`, blockmap, `SHA256SUMS.txt`). The movement that builds it is process `desktop-release` in `map/processes/desktop-release.md`.

## Why this shape

The installed app updates itself via `electron-updater` from a public GitHub releases repository (no token); `electron-builder.yml` sets the generic provider URL (`:34-40`) and the same default lives in `desktop/config/update.json`, while `desktop/src/update.js` normalizes/refuses credential or non-https feed URLs and `desktop/src/main.js:766-778` resolves env/settings/default feed. The installer bundles an already-staged runtime archive (`extraResources` `runtime`, `:23-33`) so end-user installs need no dev toolchain. Releases are built from a committed tree by `desktop/scripts/release.ps1`; the script edits only `desktop/package.json`'s version, verifies `latest.yml` names the installer version and SHA-512 matches, writes `SHA256SUMS.txt`, and publishes only with `-Publish` to `nguyenhoanhson797/my-tutor-os-releases` (`desktop/scripts/release.ps1:1-23`, `:163-177`).

## Shape

- `desktop/electron-builder.yml:1-10`: appId `os.mytutoros.monolith.desktop`, productName MyTutorOS, output `dist`, normal compression, en-US only; `:13-27` files `src/`, `config/`, `assets/`, `package.json` and extraResources `runtime`; `:34-40` generic publish feed `https://github.com/nguyenhoanhson797/my-tutor-os-releases/releases/latest/download/`, channel `latest`.
- `desktop/config/update.json`: default `feedUrl` pointing at the same public releases repo latest download.
- `desktop/scripts/release.ps1:1-23`: build/bump/stage/NSIS/check/checksums/publish notes and params; output `desktop/dist/release/<version>/` with installer, `latest.yml`, blockmap and `SHA256SUMS.txt`. `:44-61` lock + committed-tree check; `:63-80` publish downgrade/repeat refusal; `:83-109` version edit/prepare-runtime/electron-builder build; `:120-151` latest.yml checks + startup budget/SHA256SUMS; `:163-177` optional publish.
- Staging inputs: `desktop/scripts/prepare-runtime.mjs:62-66` roots, `:99` `APP_PATHS`, `:71` desktop lock; `desktop/electron-builder.yml` extraResources consumes `desktop/runtime/`.
- Update consumption: `desktop/README.md:215-247` check/download/verify/restart flow and release commands; `desktop/src/main.js:766-778` feed resolution; `desktop/src/main.js:1166-1218` updater wiring.

Citations: `desktop/electron-builder.yml:1-40`, `desktop/config/update.json:1-3`, `desktop/scripts/release.ps1:1-23`, `desktop/scripts/release.ps1:44-151`, `desktop/scripts/release.ps1:163-177`, `desktop/scripts/prepare-runtime.mjs:62-99`, `desktop/README.md:215-247`

## Connected to

- **owns:** installer packaging definition, release output/checksums format and default update feed
- **owned-by:** repository root (factory/operations, frozen path)
- **joins:** `desktop-app` (artifact ships it), `desktop-release` process (builds it), `monolith-application` + `web-app` (staged runtime inputs), external releases repo (feed/publish target)
- **looks-like-but-is-not:** `monolith/deploy/` container images (server deploy path); `monolith/runtime/` local dev stack; `landing/` public site

## If you change this

- **Hits:** `desktop-release` process; `desktop/tests/release.test.js`, `release-lock.tests.ps1`, `update.test.js`, `update-state.test.js`, `config.test.js`; installed-app update flow (feed URL/version checks); `release.ps1` output paths and external releases repo; `desktop/package.json` version edit by release script; main.js feed/updater wiring.
- **Does not hit:** production Docker images / `monolith/deploy/`, `landing/`, `monolith/relay/`; map indexes except when cards change.

## Surfaces

| Surface | Role |
|---|---|
| release operator | runs `release.ps1` (and `-Publish` explicitly) |
| GitHub releases repo (external) | hosts installer/latest.yml/blockmap/SHA256SUMS |
| installed desktop apps | poll/verify/install updates |
| desktop tests | verify release/update/config behavior |

## See

- Source: `desktop/electron-builder.yml`
- Contract: `desktop/CONTEXT.md`
- Process: `map/processes/desktop-release.md`
