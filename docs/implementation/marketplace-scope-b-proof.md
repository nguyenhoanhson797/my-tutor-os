# Marketplace scope B — publish-to-install round trip: proof report

Scope B of item 121 (marketplace cloud), against the local marketplace stub.
Scope A (#348, merged at `65d498cf`) landed the origin rule and the device-code sign-in;
this slice adds the publish and install client path on those seams.

**Status: implemented, unit-proven, and live-proven end to end against the stub** (run
twice, 2026-12-12 00:23 and 00:25 +07:00): device-code sign-in through the stub approval
page, publish (local export → listing → package upload), discovery as a second identity,
and signed install into a second local user's library all pass, with the standing negatives
(unset origin, signed out, token non-leakage both directions) asserted on the live wire.
Two client defects surfaced only in the live run and are fixed in this PR (see "Defects
found live"). Base: `origin/main` at `e1971c08`.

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
| Web marketplace vitest (9 files incl. publish/install + UI specs) | `node_modules/.bin/vitest run tests/marketplace --pool=vmThreads --no-file-parallelism` (in `monolith/application/web`) | 85 pass |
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

Not run on this machine: the full `npm run check` (production build + route-budget
measurement happens in CI) and any Electron/packaged run (item 233). The live steps below
were run after the machine window freed.

## Live proof — executed 2026-12-12

Ports: marketplace stub **8000**; local API **58000**. Everything binds loopback; the stub's
defaults are public dev values and must stay local-only.

### Environment actually used

The already-running `my-tutor-os-local` containers on this machine belong to another
worktree (`item114-piece2`) and that stack's Postgres password does not match its own
`platform.env` (proven: `password authentication failed for user "tutor"`), so the proof
built an **isolated stack in this worktree** instead of touching it: fresh generated
`.env`/`platform.env` (values never printed), compose project `scopeb-local` with its own
volumes on alternate ports (Postgres 55444, Redis 56389, Mailpit 51035/58035), migrations
applied, then API + worker from this worktree's code. Two documented local-only settings
differ from the shared stack: `PLATFORM_ASSET_STORAGE=local` with blank ClamAV host/port,
so the documented desktop fallback `LocalScanner` (size/format gate) stands in for ClamAV
for the import quarantine scan; and the deletion-ledger/staged-objects authorities
provisioned empty via the runtime's own initializers.

### Start (as run)

```powershell
# 1) Marketplace stub (private repo cloned read-only to scratch)
gh repo clone nguyenhoanhson797/mytutoros-marketplace D:\temp\opencode\mytutoros-marketplace  # @ 3f5707b4
python -m venv D:\temp\opencode\mp-venv
& D:\temp\opencode\mp-venv\Scripts\python.exe -m pip install -e .
& D:\temp\opencode\mp-venv\Scripts\uvicorn.exe marketplace.app:app --host 127.0.0.1 --port 8000
#    started 2026-12-11T23:48+07:00; GET /healthz -> {"status":"ok"}
#    defaults: stub controls ON, admin token `stub-admin-token`, signing key_id `stub-key-1`
& D:\temp\opencode\mp-venv\Scripts\python.exe -m marketplace.signing
#    -> key_id=stub-key-1 public_key=QicVbt8OnNWF8Yb89d4OZ4ofN9-RKvNlhav9Nz4TpbY

# 2) Isolated local stack (this worktree)
pwsh monolith/runtime/Initialize-LocalEnvironment.ps1        # then ports patched to the alternates above
pwsh monolith/runtime/Initialize-PlatformEnvironment.ps1     # + appended: PLATFORM_ASSET_STORAGE=local,
                                                             # blank PLATFORM_CLAMAV_HOST/PORT, agent off
docker compose -p scopeb-local --env-file monolith/runtime/.env -f monolith/runtime/compose.yaml up -d postgres redis mailpit
#    containers up 2026-12-12T00:01+07:00
. ../runtime/Import-PlatformEnvironment.ps1                  # in monolith/application
.venv/Scripts/python.exe -m alembic -c alembic.ini upgrade head   # exit 0
pwsh monolith/runtime/Start-PlatformApi.ps1                  # :58000
pwsh monolith/runtime/Start-PlatformWorker.ps1
```

The proof drives the **real client code** (fetch transport + in-memory page store — the
browser-dev path; the desktop DPAPI path is unit-proven and rides the packaged gate,
item 233) from an env-gated vitest harness (`SCOPE_B_LIVE=1`, not committed). Harness
plumbing is confined to the fetch boundary — relative same-origin paths pointed at the
local API port, the local session cookie carried manually, Node's `Blob` substituted for
jsdom's (Node's fetch cannot serialize the jsdom realm's `Blob`; byte-identical otherwise).
Device approval posts the same forms the stub approval page posts (stub sign-in, then
approve), with the page's own cookie. Marketplace origin is explicit
(`http://127.0.0.1:8000`); no default is relied on anywhere.

### Steps (final run evidence, 2026-12-12T00:25+07:00)

Command: `$env:SCOPE_B_LIVE="1"; node_modules/.bin/vitest run tests/marketplace/live-proof.spec.ts --pool=vmThreads --no-file-parallelism --reporter=verbose`
(in `monolith/application/web`) — **exit 0**, twice in a row.

```
[live-proof] setup: local course 6ce94466-… release 499b652a-…
[live-proof] sign-in: creator acc_0001 approved via stub page; tokens held by page store only
[live-proof] publish: listing lst_0019 pending; package pkg_4dd29ed82705acc2 1092 bytes sha256 4dd29ed82705…
[live-proof] stub-harness: listing approved; entitlement granted to acc_0004
[live-proof] discover: second identity acc_0004 found listing via catalog search and detail
[live-proof] install: entitlement ent_0009 verified and imported locally as course 5e30d6e5-…
[live-proof] negative-unset: unset origin refused (problem=unset, desktop code marketplace_host_not_configured); zero network calls
[live-proof] negative-signed-out: signed-out publish refused before any network call
[live-proof] non-leakage: no marketplace bearer on local requests; no cookie/CSRF/tenant on marketplace requests
```

1. **Sign in — PASS.** Device code requested by the client, approved on the stub page as
   creator `acc_0001` (Mina): `POST /_stub/sign-in` (`account_id=acc_0001`, sets the page
   `mt_session` cookie), then `POST /device` (`action=approve`). Client poll approved;
   tokens exist only in the page memory store.
2. **Publish — PASS.** A text-only local course (`allow_export: true`) was created and
   published as a release through the local API (verified user via Mailpit), exported by
   the real local ops, then `submitListing` + `uploadReleasePackage`:
   `lst_0019` pending, package `pkg_4dd29ed82705acc2`, 1092 bytes. Harness moderation
   (stub-only, admin header): `POST /_stub/listings/lst_0019/decision`
   `{"decision":"approved"}` → 200.
3. **Discover — PASS.** Second identity `acc_0004` (Linh) signed in the same way;
   `searchCatalogListings({q:"Scope B Proof"})` contains `lst_0019`;
   `getCatalogListing` returns the detail.
4. **Install — PASS.** Harness grant (stub-only): `POST /_stub/entitlements`
   `{account_id:"acc_0004",listing_id:"lst_0019"}` → 201. As a **second local user**,
   `installEntitlement` verified both signatures against the pinned stub key, then imported
   locally: course `5e30d6e5-…` present in the buyer's local library with its modules.
5. **Standing negatives — PASS.** Unset origin: transport chooser refuses
   (`problem:"unset"`; desktop refusal code `marketplace_host_not_configured`) with **zero**
   recorded network calls. Signed-out `submitListing`: refuses with **zero** network calls.
   Non-leakage asserted over every recorded live header in both directions: no marketplace
   bearer on any local request; no `Cookie`/`X-CSRF-Token`/`X-Tenant-ID` on any
   marketplace request.

### Defects found live and fixed in this PR

- **`bb534ad7`** — the local API commits a job enqueue in session cleanup *after* the
  response, so the first `GET /jobs/{id}` polls can read `404` for a job that exists
  (deterministic on loopback). `pollJob` now tolerates a short visibility lag at the head
  of the poll and still surfaces a job that never appears. Unit-tested both ways.
- **`a0e8478a`** — the contract types `ListingDetail.description` as a plain string and the
  stub answers `""` for a listing submitted without one, which is every listing the publish
  form creates. The detail parser required non-empty text and refused a contract-valid
  answer; it now accepts the empty string for that field (missing/non-string still refuses).

### Stop (as run after the proof)

```powershell
# Ctrl-C the uvicorn stub (stop the process listening on 127.0.0.1:8000); stop the API and
# worker background processes; then:
docker compose -p scopeb-local --env-file monolith/runtime/.env -f monolith/runtime/compose.yaml down -v
```

## Open items

- Packaged-build proof (including WebCrypto Ed25519 availability in the packaged
  renderer's Chromium) is item 233, a separate later gate; this slice's verification
  fails closed if the platform cannot verify. The live proof above used the browser-dev
  fetch transport; the desktop DPAPI transport path is unit-proven here and live-proven
  only under item 233.
- Asset-bearing courses cannot publish to marketplace v1 (`invalid_package`); that is the
  contract's stated v1 limit, not a client gap.
- The settings route budget is measured by CI's production build check; this slice adds
  no budget raise and keeps the panel behind the card's existing dynamic import.
