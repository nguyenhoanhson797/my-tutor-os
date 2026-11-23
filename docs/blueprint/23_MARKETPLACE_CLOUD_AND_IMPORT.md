# 23 - Marketplace is cloud only; local apps buy and import

> **Status:** Proposed - owner decisions in section 8 are accepted for the first slice
> (manual, operator-recorded entitlements); payment-provider checkout is deferred.
> **Date:** 2026-11-21
> **Scope:** the marketplace boundary, the course-package format, and the import path into a
> local or self-hosted instance. Companion to `22_RUNTIME_MODES_AND_ADAPTERS.md`.

## 1. The rule

The marketplace is a **cloud-only bounded context**. Local and self-hosted instances are
**clients** of it: they can authenticate, buy, download a package and import it. They never
host listings, never take payments, and never depend on the marketplace to run.

Consequences, stated plainly:

- A local app without a network still works. It just cannot buy or download.
- An imported course is a **local copy**, not a streamed entitlement. It works offline
  within its license terms.
- The cloud learns *what was bought*, never *what was learned*. Progress stays local.
- No marketplace code path exists in the local runtime beyond a client port and a verifier.

## 2. What exists today, and what does not

Worth knowing before scoping: the word "package" does not appear anywhere in
`mytutoros-api/app`, and no router serves one.

| Piece | State |
|---|---|
| Catalog listings, discovery, submit-for-review, takedown | **exists** (`app/services/catalog.py`, `catalog` router) |
| License on a course (`allow_edit`, `allow_remix`) and an `imported` flag whose license is immutable | **exists** (`app/services/courses.py`, enforced on edit and publish) |
| Marketplace vocabulary in the UI (listing, highlights, "live in the marketplace", takedown before delete) | **exists** (i18n across seven locales) |
| Course package format (export/import, integrity, manifest) | **first slice built** - `app/services/packages.py`, `GET /courses/{id}/releases/{rid}/package`, `POST /imports`; digest-checked zip, licence-gated, answers restored. An optional signed entitlement member is verified on import; assets are not carried |
| Package import into a local instance | **first slice built** - import creates a draft with `imported = true`, owner = caller, workspace = caller's |
| Offers and manual entitlements | **first slice built** - `marketplace_offers` / `marketplace_entitlements` (migration 0012), operator-only create/publish/record/revoke, buyer library and signed package download; routes exist only when `MARKETPLACE_ENABLED=true` |
| Signed package entitlement | **first slice built** - `entitlement.json` signed with RSA-PSS/SHA-256 by the cloud key; local import verifies it against the pinned `MARKETPLACE_PUBLIC_KEY` |
| Payments, payouts, orders | **not built** (and payouts are explicitly out of charter scope at cutover); the first slice records a purchase the operator already completed out of band |

So the requirement is not a UI change. It is a contract (package + entitlement) and two
bounded contexts (commerce in the cloud, import in the client).

## 3. The three artifacts

### 3.1 Course package (a file, versioned)

```text
course-package/
  manifest.json      # schema_version, package_id, course_id, release_id, title,
                     # license, attribution, min_app_version, created_at
  content/           # the release snapshot: modules, lessons, blocks
  assets/            # binary assets, each with sha256 in the manifest
  entitlement.json   # canonical JSON + RSA-PSS/SHA-256 signature over the document
```

Rules:

- The manifest is the authority; the digest covers manifest + content + assets.
- The package is signed by the marketplace key. The client pins the public key, so import
  verifies **offline**.
- Assets keep their hashes; the client re-hashes after extraction.
- `schema_version` and `min_app_version` are checked before import; an old app refuses with
  an upgrade message rather than half-importing.
- The license block is the same shape the API already enforces, so an imported course keeps
  its edit/remix restrictions after import.

### 3.2 Entitlement (a signed, offline-verifiable token)

```json
{
  "entitlement_id": "...",
  "buyer_account": "...",
  "course_id": "...",
  "package_id": "...",
  "license": {"allow_edit": false, "allow_remix": false, "attribution": "..."},
  "issued_at": "...",
  "expires_at": null,
  "grace_days": 0
}
```

Signed by the marketplace, verified against the same pinned key. It is what makes "bought"
provable to a device that is offline. It is not a license server call; it is a document.

### 3.3 Order (a cloud record only)

Order, payment intent, receipt and refund live in the cloud. The local app never sees a
payment credential and never talks to the payment provider.

## 3.4 What the first slice does, and does not

Built in `mytutoros-api` at `52f468c`:

- `GET /api/v1/releases/{release_id}/package` returns a zip with canonical
  `manifest.json` and `content.json`; the licence must set `allow_export`, and the caller
  must be able to read the release. The route is release-scoped because a release id is
  unique and already authorizes the read - the client no longer needs the course id.
- **Protected grading keys are restored before export.** The release row stores the reader
  snapshot with `answer`/`explanation` stripped into `release_answers`; the package merges
  them back, so an imported copy can grade its own quizzes when re-published. Without this,
  a paid package would import with ungradeable quizzes.
- `POST /api/v1/imports` takes the zip (max 32 MiB), checks the schema version, the minimum
  app version, the SHA-256 of `content.json` and the licence, then creates a **draft** with
  `imported = true` in the caller's workspace. Publishing stays a local decision.
- Four tests plus an HTTP round trip: the zip downloads with `application/zip` and a
  filename, then uploads back through `POST /imports` and becomes a draft. Tamper
  rejection, export denied without `allow_export`, and import denied by a package that
  refuses it are covered at the service level.

Not built yet, and named so nobody assumes otherwise:

- **No assets.** Blocks that reference assets are validated by the existing import path, but
  the package does not carry the binaries. That needs the object-store port from doc 22;
  until then an asset-bearing course is not safely portable.
- **No payment provider.** The first slice records a purchase the operator already took
  (invoice, bank transfer, manual arrangement). Checkout, receipts, refunds and payouts are
  still cloud-only work for a later slice.
- **The UI is wired to the real endpoints now** - see the correction below - but there is no
  marketplace connector, so a UI "import" still means a file the user already has.

### 3.5 Manual entitlement slice (2026-11-21)

The commerce boundary is now real without a payment provider:

- `app/models/marketplace.py` and migration `0012` add `marketplace_offers` (one offer per
  immutable release, `draft|published|delisted`) and `marketplace_entitlements` (one row per
  buyer/offer, `active|revoked`, `source = manual`).
- `app/services/marketplace.py` creates a draft offer only for a release whose license
  permits export, publishes it, records a manual purchase by the buyer's account email,
  revokes it, lists the buyer's library and builds the release package with an
  `entitlement.json` member.
- The entitlement is a canonical JSON document (`schema_version`, `issuer`, `offer_id`,
  `release_id`, `entitlement_id`, `buyer_user_id`, `buyer_email`, `content_sha256`,
  `issued_at`) signed with RSA-PSS/SHA-256 using `MARKETPLACE_SIGNING_KEY`. A local import
  verifies it against the pinned `MARKETPLACE_PUBLIC_KEY` before creating a draft.
- Every route is registered only when `DEPLOYMENT_ROLE=cloud` and `MARKETPLACE_ENABLED=true`.
  The setting is refused outside the cloud role (and on a device home), and catalog listing
  writes require the cloud role, so a laptop or self-host instance cannot accidentally host
  commerce. The capability manifest reports the same switch.
- The desktop device home pins the cloud key by placing the PEM at
  `<home>/secrets/marketplace_public_key.pem` (or setting
  `MYTUTOROS_MARKETPLACE_PUBLIC_KEY`); the shell injects it as `MARKETPLACE_PUBLIC_KEY`
  without writing it to the dotenv file, so a local import can verify a signed package
  offline.
- Service tests cover: non-operator refusal, non-exportable refusal, draft/publish, manual
  grant, duplicate conflict, buyer library, offline import with the pinned key, clear refusal
  without the key, tamper rejection, revocation, and the capability switch.

Correction: the web client already had a package screen, but it was wired to endpoints that
never existed (`/releases/{id}/exports`, `/packages/imports`, `/jobs/{id}`, `/assets`,
`/packages/results/{id}`), including a quarantine and safety-scan flow the API does not
implement. That screen now uses the real two endpoints: the release picker downloads through
`platformDownload` (bearer-aware, saves the server's filename) and the file picker posts the
zip to `POST /imports`, showing the created draft with a link. The phantom job, scan and
upload-id controls are gone rather than stubbed, which is the project rule for unsupported
actions. Ten new copy keys were added to all seven locales.

## 4. The four flows

1. **Publish (creator, cloud).** Existing catalog submit/approve/takedown, plus a package
   build step that produces the signed artifact from an immutable release. The package is
   built once per release and hosted by the cloud.
2. **Buy (any client, online).** The client opens a hosted checkout with the marketplace
   account; the purchase completes in the browser or an in-app webview. The client never
   handles card data. On completion the cloud issues the entitlement.
3. **Import (local or self-hosted, online then offline).** The client downloads the package
   for its entitlement, verifies signature and hashes, scans assets locally, and writes a
   course with `imported = true` and the license preserved. From that point the course is
   local and works offline.
4. **Revalidate (optional, policy).** If the entitlement is time-limited or the owner wants
   refund enforcement, the client may re-check online within a grace window. Default:
   perpetual entitlement, no call home, no revocation of copies already imported.

Explicit non-goal: syncing an imported course back to the cloud. Import is a copy; edits
stay local unless the user publishes their own derivative, which the license may allow or
forbid (already modelled).

## 5. Ports to add (extends doc 22)

```python
class MarketplaceClient(Protocol):
    def checkout(self, account: AccountRef, package_id: str) -> CheckoutHandle: ...
    def download(self, entitlement: Entitlement, dest: Path) -> None: ...
    def list_entitlements(self, account: AccountRef) -> list[Entitlement]: ...

class EntitlementVerifier(Protocol):
    def verify(self, token: bytes, package: PackageManifest) -> Entitlement: ...

class PackageImporter(Protocol):
    def import_package(self, workspace: UUID, package: Path) -> ImportReport: ...

class PaymentProvider(Protocol):      # cloud only, never in a local runtime
    def create_checkout(...): ...
    def handle_webhook(...): ...
```

The local runtime gets `MarketplaceClient` + `EntitlementVerifier` + `PackageImporter` and a
no-op `PaymentProvider`. The cloud runtime gets all four. The composition root decides, not
the feature code - same rule as doc 22.

## 6. Identity for local apps

A local instance has its own users. Buying needs a **marketplace account**, which is a cloud
account. Link them explicitly:

- device-code or OAuth flow from the local app to the marketplace, once;
- the local user record stores the marketplace account id, never a password;
- purchases are attributed to that account, so an operator cannot silently buy under
  someone else's identity;
- a local instance may be single-user (one marketplace account) or multi-user (each user
  links their own) - the port takes an `AccountRef`, so both work.

## 7. Trust, safety and the honest limits

- **Verify before import.** Signature, hashes, schema version, license. An unsigned or
  tampered package is refused with a named reason.
- **Scan locally too.** The cloud scans on upload; the client re-scans or at least re-hashes
  on import, because it is now the device's content. Quarantine a failing asset instead of
  importing it.
- **Revocation is not deletion.** An offline copy cannot be recalled. Say it in the terms:
  a refund stops future downloads; a periodic online check with a grace window is the only
  way to do better, and it is a product decision, not a technical one.
- **Privacy.** The local app sends the account token and package id; it does not send
  progress, notes or local courses. The marketplace sees orders, not learning.
- **The cloud is not in the loop for teaching.** Lessons, quizzes and agent turns work with
  the network off.

## 8. Owner decisions

| # | Decision | Recommendation |
|---|---|---|
| 1 | Entitlement lifetime: perpetual with no revalidation, or time-limited with grace | Perpetual; refunds stop future downloads. Simplest promise, least phone-home |
| 2 | What the local app may do with an imported course | Keep the license as authored (edit/remix forbidden unless granted) and block re-publishing a derivative; that is already the API rule |
| 3 | Are marketplace accounts the same accounts as the hosted app | Yes - one cloud identity, linked by device code; avoids a second password store |
| 4 | Package signing key custody | Marketplace service signs; public key pinned in the client and rotated with an overlap window |

## 9. Phasing

- **P1 (before any public marketplace):** package format + export from an immutable release +
  import into a local instance, unsigned in staging, signed before beta. This is the part
  that must exist for "local users can import".
- **P2:** entitlements + checkout + download; refunds defined; the client connector.
- **P3:** marketplace as a cloud module with its own limits, moderation and payouts - the
  charter keeps payouts out until after cutover.

## 10. What this does not change

- The three service boundaries and the runtime presets in doc 22.
- The catalog as it exists today: free, public listings keep working with no account.
- The rule that a local app never needs the cloud to teach.
