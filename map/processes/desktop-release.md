---
type: process
status: verified
title: desktop-release
description: Build, verify and optionally publish a Windows desktop release from a committed tree.
consumes: ["../objects/product/desktop-app.md", "../objects/operations/desktop-release.md", "../objects/product/web-app.md", "../objects/product/monolith-application.md"]
produces: ["../objects/operations/desktop-release.md"]
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# desktop-release

Building a Windows desktop release with `desktop/scripts/release.ps1`: bump `desktop/package.json` version, stage the runtime, build the NSIS installer, verify `latest.yml`/checksums, and optionally publish to the external releases repository.

## Input → Movement → Output

The input is a clean committed tree and a `-Version X.Y.Z` (plus optional switches `-SkipRuntime`, `-SkipWeb`, `-CheckStartup`, `-Publish`; `-Publish` also needs `gh` auth and a version newer than latest published). The movement takes a release lock, edits only `desktop/package.json`'s version, runs `prepare-runtime` unless skipped, builds the NSIS installer unsigned with electron-builder `--publish never`, checks `latest.yml` against installer name/version/SHA-512, writes `SHA256SUMS.txt` and optionally creates the GitHub release with installer, `latest.yml`, blockmap and sums. The output is `desktop/dist/release/<version>/` artifacts, or those artifacts uploaded as release `v<version>` in `nguyenhoanhson797/my-tutor-os-releases` when `-Publish` is given.

## Why this shape

Releases must be reproducible from a commit: the script refuses a dirty tree except the expected `desktop/package.json` version edit, takes a lock to prevent concurrent builds, and refuses a publish that is not newer than the published feed because installed apps never downgrade or take a repeated version. electron-builder itself never publishes (`--publish never`); publishing is an explicit separate `gh release create` after installer verification. `prepare-runtime` stages pinned Python/Postgres/mailpit/web/MSVC runtime and app roots (`APP_PATHS`) into one archived runtime; the installed app's electron-updater reads `latest.yml` and verifies the installer SHA-512 before install.

## Steps

1. Validate version and take the release lock; resolve HEAD and refuse uncommitted changes except `desktop/package.json`: `desktop/scripts/release.ps1:30-61`.
2. With `-Publish`, verify `gh` auth and that the version is newer than the latest published release in `nguyenhoanhson797/my-tutor-os-releases`: `desktop/scripts/release.ps1:63-80`.
3. Edit only the top-level version in `desktop/package.json`, stage runtime via `npm run prepare-runtime` unless `-SkipRuntime`: `desktop/scripts/release.ps1:83-99`; staging rules `desktop/scripts/prepare-runtime.mjs:62-99`.
4. Build the unsigned NSIS installer with electron-builder (`--win nsis --publish never`): `desktop/scripts/release.ps1:101-109`; packaging definition `desktop/electron-builder.yml:1-40`.
5. Verify `latest.yml` names the version and installer and its SHA-512 matches; optionally measure the 5-run startup budget; assemble `SHA256SUMS.txt` into `desktop/dist/release/<version>/`: `desktop/scripts/release.ps1:113-151`.
6. When `-Publish` was given, create the GitHub release `v<version>` with installer, `latest.yml`, blockmap and `SHA256SUMS.txt`: `desktop/scripts/release.ps1:163-177`.

Citations: `desktop/scripts/release.ps1:1-23`, `desktop/scripts/release.ps1:30-109`, `desktop/scripts/release.ps1:113-151`, `desktop/scripts/release.ps1:163-177`, `desktop/electron-builder.yml:23-40`, `desktop/scripts/prepare-runtime.mjs:62-99`, `desktop/config/update.json:1-3`, `desktop/README.md:245-258`

## If you change this

- **Hits:** `objects/operations/desktop-release.md` packaging/feed config; release script/tests (`desktop/tests/release.test.js`, `update*.test.js`, `release-lock.tests.ps1`); `prepare-runtime.mjs` and its test if staging changes; `desktop/package.json` version; external releases repo and installed clients; `desktop/README.md`.
- **Does not hit:** production Docker images / `monolith/deploy/`; `landing/`; `monolith/relay/`; CI `images` job.

## Surfaces

| Surface | Role |
|---|---|
| release operator | runs `desktop/scripts/release.ps1` (publish only explicitly) |
| external GitHub releases repo | hosts installer/latest.yml/blockmap/SHA256SUMS |
| installed desktop app (electron-updater) | checks feed, downloads, verifies SHA-512, installs |
| desktop tests | guard release/feed/update behavior |

## See

- Objects: [`desktop-app`](../objects/product/desktop-app.md), [`desktop-release`](../objects/operations/desktop-release.md)
- Source: `desktop/scripts/release.ps1`
- Detail: `desktop/README.md`
