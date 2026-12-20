# desktop — Windows desktop shell contract

**Job:** Electron shell (`src/`) and Python helpers (`python/`) that run the monolith locally
with their own ports, data home and updater; packaging/runtime staging scripts (`scripts/`),
pinned requirements, MSVC runtime, assets and feed config.

## Inputs

- `desktop/package.json`
- `desktop/electron-builder.yml`
- `desktop/scripts/prepare-runtime.mjs`
- `desktop/scripts/release.ps1`
- `desktop/scripts/staged-runtime-gate.ps1`
- `desktop/src/main.js`
- `desktop/README.md`
- `desktop/requirements/windows-x64-desktop.lock.txt`
- `desktop/config/update.json`

## Rules

- Not a dev stack: no dev server; the default profile extracts a staged `runtime.7z` on first
  start into `%LOCALAPPDATA%\MyTutorOS\runtime\<sha256>`, while an explicitly isolated profile
  extracts under its own data home and uses its own recorded ports (`home.json`); data stays
  outside the install folder either way.
- `prepare-runtime.mjs` resolves repo roots at `:62-66`, stages `APP_PATHS` (`:99`, mirrors
  `monolith/deploy/Dockerfile.api` COPY roots), builds the production web app, checks PE imports
  and stages notices; changing those app roots hits both places.
- Updates come only from the public releases feed (`config/update.json` /
  `electron-builder.yml:34-40`), with credential/query/non-https URLs refused; a dev run never
  self-updates. `desktop/tests/notices.test.js` reads
  `monolith/application/THIRD_PARTY_NOTICES.md`.
- `release.ps1` builds from a committed tree (only `desktop/package.json` version may be
  changed by the script), refuses downgrade/repeated publish and uploads only with `-Publish`.
- Keep `desktop/README.md` as the detailed reference; `desktop/` is classified as both web and
  desktop by `check-pr-decisions.ps1`.

## Check

From `desktop`: `node --test tests/*.test.js` (`npm test`) and
`python -m unittest discover -s python/tests -t python` (`npm run test:python`); CI job
`desktop` runs both on Windows. `check-pr` also runs an import check of
`desktop/scripts/prepare-runtime.mjs` without building; `node scripts/check-runtime-imports.mjs
<dir>` checks staged PE imports.
