# Marketplace scope B — publish-to-install round trip: proof report

Scope B of item 121 (marketplace cloud), against the local marketplace stub.
Scope A (#348, merged at `65d498cf`) landed the origin rule and the device-code sign-in;
this slice adds the publish and install client path on those seams.

**Status: the client path is implemented and unit-proven. The live round trip (steps 1–4
below) has NOT been run yet.** This machine's live window was occupied by the QA security
run while this slice was prepared, and the standing machine limit forbids starting the
local stack, the stub service, production builds or an Electron run in that window. The
exact commands, ports and start/stop steps are ready below; each live step is listed as
waiting, never as passed.

## Contract source

Private repo `nguyenhoanhson797/mytutoros-marketplace`, `openapi/marketplace-v1.yaml` at
HEAD `3f5707b403b9812b21703946bfdbeb96e07bb97a` ("Marketplace v1: package upload, binary
download, device approval (#2)"). Read-only; nothing in that repo was changed.

Operations the client now calls, by name:

| Operation | Path | Used for |
|---|---|---|
| `submitListing` | `POST /courses/{courseId}/listings` | publish step 2 (creates listing + release) |
| `getOwnerListing` | `GET /listings/{listingId}` | owner view / moderation state |
| `uploadReleasePackage` | `PUT /releases/{releaseId}/package` | publish step 2 (`.coursepkg` bytes + `X-Content-Sha256`) |
| `buildReleasePackage` | `POST /releases/{releaseId}/package` | service-built package (client method; the proof uploads local bytes) |
| `searchCatalogListings` | `GET /catalog/listings` | discover step 3 |
| `getCatalogListing` | `GET /catalog/listings/{listingId}` | listing detail |
| `listEntitlements` | `GET /entitlements` | install step 4 (buyer's library) |
| `getEntitlementPackageStatements` | `GET /entitlements/{id}/package/statements` | canonical signed statements |
| `getEntitlementPackage` | `GET /entitlements/{id}/package` | install step 4 (package bytes) |

How a release comes to exist (read from the contract before coding):
`submitListing`'s body carries a client-supplied `release_id`; submitting creates the
listing **and its release** (`pending`). `uploadReleasePackage` then attaches bytes to a
release of one of the caller's listings — unknown or foreign releases answer the same
`404`. So the publish order is fixed: export locally → submit (using the local release id
as `release_id`, which ties the marketplace release to the local one) → upload. There is
no missing operation; no change request is needed from the private service for this slice.

Two stub-only harness actions are **not** contract operations and the client never calls
them: moderation approval (`POST /_stub/listings/{id}/decision`) makes a pending listing
public, and an entitlement grant (`POST /_stub/entitlements`) gives the second identity a
library row. The live proof below drives them with `curl` and the stub admin token, the
same way the service's own README walks the stub.

Package caveat from the contract: v1 packages hold text content only (`assets` empty,
`files` just `course.json`). A local course whose blocks reference assets exports a package
with asset entries and the service refuses it `422 invalid_package`. The live proof must
use a text-only course with `allow_export: true` in its license.

## What changed

- **Contract types** (`shared/api/marketplace/contract.ts`): `ListingSubmission`,
  `OwnerListing`, `StoredPackage`, `CoursePackageManifest`, `Listing`/`ListingDetail`/
  `ListingPage`, `Entitlement`/`EntitlementPage`, `PackageStatement`, `SignedEntitlement`,
  `EntitlementPackage`, with parsers in the existing style. Still the only place restating
  marketplace shapes; no barrel, no local catalog types.
- **Binary transport** (`transport-types.ts`, `transport-fetch.ts`,
  `transport-desktop.ts`, desktop `marketplace-transport.js` + `preload.js`): the request
  envelope gains `binaryBody`, a claimed `binarySha256`, `idempotencyKey` and
  `expectBinary`; replies gain `bytes`. The page still cannot name a host, a header or a
  token: the Electron main process (and, in browser-dev, the fetch transport) recomputes
  the SHA-256 from the bytes, refuses a mismatch `422 bad_digest` before any network call,
  sets `Content-Type: application/octet-stream` / `X-Content-Sha256` / `Idempotency-Key`
  itself, and caps both directions at the contract's 32 MiB (`413 payload_too_large`).
  Trusted-sender checks are unchanged on the existing channels.
- **Client** (`client.ts`): the nine operations above. Search/catalog reads are public
  (`auth: "none"`, never a token); publish/install go through the existing
  refresh-and-retry-once authorized path, so signed-out calls refuse before any transport
  call. The upload digest is taken from the bytes in the client and recomputed by each
  transport.
- **Install verification** (`verify.ts`, `config.ts`): before import, the canonical
  statements (not the download's side-channel headers) are checked — a signing key is
  pinned in the build, the bytes' SHA-256 and size match the signed package statement, the
  entitlement is for the same release and unexpired, and both Ed25519 signatures verify
  over canonical JSON against the pinned key. No pinned key ⇒ refuse
  (`signing_key_not_pinned`); verification never skips. The key comes from
  `NEXT_PUBLIC_MARKETPLACE_SIGNING_PUBLIC_KEY` (+ optional
  `NEXT_PUBLIC_MARKETPLACE_SIGNING_KEY_ID`), read only in `config.ts`. For the stub's
  default seed the public key is `QicVbt8OnNWF8Yb89d4OZ4ofN9-RKvNlhav9Nz4TpbY` with
  `key_id` `stub-key-1` (recompute any time with `python -m marketplace.signing` in the
  stub checkout); a real deployment pins its own.
- **Local half** (`features/settings/sections/marketplace-local/localPackage.ts`, composed
  by `GeneralSettingsPage`, consumed through `publish-install.ts`): export by job +
  download, import by quarantine upload + safety scan + import job — through the local
  product's own `platformFetch` (cookie, CSRF, tenant), exactly as the sharing workspace
  already does. A generic `binary` read option was added to `platformFetch` in
  `shared/api/platform.ts` so the binary download also goes through the sanctioned client
  (no raw `fetch`, no literal `/api/v1/` outside it). The marketplace module and card import nothing local; the
  composition root passes the operations in, which keeps the seam test intact.
- **UI** (`MarketplacePublishInstall.tsx`, shown in the signed-in account card only):
  catalog search, publish form (local course + release, listing fields, allow-export),
  upload retry after a partial failure, entitlement library + install. The card remains
  behind the settings page's existing dynamic import; no route budget was raised.
- **Locales + env docs**: the panel's strings in all seven `settings.json` catalogs; the
  two signing-key variables in `docs/operations/ENV_VARIABLES.md`.

## Unit proof (run on this machine, targeted only)

| Suite | Command | Result |
|---|---|---|
| Desktop transport/tokens/preload | `node --test desktop/tests/marketplace-transport.test.js desktop/tests/marketplace-tokens.test.js desktop/tests/external-links.test.js` | 49 pass |
| Web marketplace vitest (9 files incl. new publish/install + UI specs) | `node_modules/.bin/vitest run tests/marketplace --no-file-parallelism` (in `monolith/application/web`) | 82 pass |
| Web node tests (seam, architecture, contracts…) | `node ./scripts/run-node-tests.mjs` | 304 pass |
| Lint (touched files), dependency-cruiser, file-size, feature-boundaries, i18n parity/audit, design tokens, contracts | targeted runs | clean |

Behaviours pinned by the new tests, beyond the happy paths:

- Publish: export runs **before** submit (a failed export creates no listing and makes no
  network call); upload sends the unchanged bytes, bearer only, `credentials: "omit"`, no
  local cookie/CSRF/tenant header, digest header recomputed from the bytes.
- Signed-out publish/install refuse with **no network call and no transport call**;
  unset/invalid/insecure origin chooses no transport (`marketplace_host_not_configured`
  and siblings at the desktop main, which also makes **no vault call** — counted).
- Oversize package (33,554,433 bytes) refuses `413 payload_too_large` before the network;
  a claimed digest that disagrees refuses `422 bad_digest` before the network; the page
  cannot inject `Authorization`/`X-Content-Sha256` headers even alongside a binary body.
- Install: tampered bytes refuse `package_digest_mismatch`; signatures by another key
  refuse; no pinned key refuses `signing_key_not_pinned`; in every refusal the local
  importer is never called. Marketplace tokens never appear on local requests and local
  credentials never appear on marketplace requests (both directions asserted on the wire
  shape of every recorded call).

Not run here (by the machine limit): the full `npm run check` (production build +
route-budget measurement happens in CI), any Electron/packaged run, and the live steps
below.

## Live proof — WAITING for a free machine window

Ports: marketplace stub **8000**; local product web **53000**, API **58000**
(`monolith/runtime/mtos.ps1`). Everything binds loopback; the stub's defaults are public
dev values and must stay local-only.

### Start

```powershell
# 1) Marketplace stub (separate checkout of the private repo; Python 3.13)
cd <mp-checkout>; python -m venv .venv; .\.venv\Scripts\Activate.ps1
pip install -e ".[dev]"
uvicorn marketplace.app:app --host 127.0.0.1 --port 8000
#    defaults: stub controls ON, admin token `stub-admin-token`, signing key_id `stub-key-1`
python -m marketplace.signing   # prints the pinned public key to configure below

# 2) Local product stack (repo root, PowerShell 7, Docker running)
$env:NEXT_PUBLIC_MARKETPLACE_URL = "http://127.0.0.1:8000"
$env:NEXT_PUBLIC_MARKETPLACE_SIGNING_PUBLIC_KEY = "QicVbt8OnNWF8Yb89d4OZ4ofN9-RKvNlhav9Nz4TpbY"  # from step 1
$env:NEXT_PUBLIC_MARKETPLACE_SIGNING_KEY_ID = "stub-key-1"
pwsh monolith/runtime/mtos.ps1 start
pwsh monolith/runtime/mtos.ps1 status
```

For the desktop-shell variant (tokens in the DPAPI vault, main-process transport),
instead of the browser-dev transport: `npm ci` in `desktop/` (full install), then with the
same three variables set, `npm run prepare-runtime` and `npm start`. The origin may
alternatively be given to the shell at runtime as `MYTUTOROS_MARKETPLACE_URL=http://127.0.0.1:8000`;
the proof sets it explicitly either way and never relies on a default. No packaged run in
this slice (packaged proof rides item 184).

### Steps (each currently WAITING)

1. **Sign in (device code through the stub approval page).**
   Settings → General → Marketplace account → “Sign in to the marketplace”. On the stub
   page, sign in as the seeded creator (`POST http://127.0.0.1:8000/_stub/sign-in` with
   `account_id=acc_0001`, the stub's own form) and approve the code. Expected: card shows
   Mina, creator role; tokens only in the vault (desktop) or page memory (browser-dev).
2. **Publish.** In the card's publish panel choose a text-only local course + published
   release (license allows export), publish. Expected: listing created `pending`, package
   uploaded (201). Then the harness moderation step (stub-only, not a client call):
   `POST http://127.0.0.1:8000/_stub/listings/{listingId}/decision` with header
   `X-Stub-Admin-Token: stub-admin-token`, body `{"decision":"approved"}`. Expected:
   `GET /api/v1/catalog/listings/{id}` answers 200 instead of 404.
3. **Discover as a second identity.** Sign out; sign in again approving as `acc_0004`
   (buyer Linh). Search the catalog panel for the title. Expected: the listing is found.
4. **Install.** Harness grant (stub-only): `POST http://127.0.0.1:8000/_stub/entitlements`
   with the admin header, body `{"account_id":"acc_0004","listing_id":"{id}","source":"grant"}`.
   Then “Load my library” → Install. Expected: statements verified against the pinned
   stub key, package imported locally, “Open the imported draft” leads to the usable local
   course. Negatives to re-check live if time permits: unset
   `MYTUTOROS_MARKETPLACE_URL` ⇒ `marketplace_host_not_configured` with no vault/network
   activity; signed-out publish ⇒ refusal with no request sent.

### Stop

```powershell
# Ctrl-C the uvicorn stub; then, from the repo root:
pwsh monolith/runtime/mtos.ps1 stop
# desktop variant: close the Electron window.
```

## Open items

- Packaged-build proof (including WebCrypto Ed25519 availability in the packaged
  renderer's Chromium) rides item 184; this slice's verification fails closed if the
  platform cannot verify.
- Asset-bearing courses cannot publish to marketplace v1 (`invalid_package`); that is the
  contract's stated v1 limit, not a client gap.
- The settings route budget is measured by CI's production build check; this slice adds
  no budget raise and keeps the panel behind the card's existing dynamic import.
