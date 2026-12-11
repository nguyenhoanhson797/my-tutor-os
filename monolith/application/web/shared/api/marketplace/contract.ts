/**
 * Types mirror openapi/marketplace-v1.yaml (private marketplace repo, mytutoros-marketplace);
 * this copy is deliberate and must not be shared.
 *
 * It is the only place in the web app that restates marketplace shapes. Import it by this direct
 * path from marketplace code only (shared/api/marketplace and the marketplace account card);
 * never re-export it from a barrel, and never reach for the local catalog's types instead, even
 * where a field looks alike: the two can drift, and the contract is the source of truth. When
 * the contract changes a field, the diff lands in this file.
 *
 * Scope: the sign-in operations (requestDeviceCode, pollDeviceToken, refreshToken, getSession,
 * getMe), the publish operations (submitListing, uploadReleasePackage, buildReleasePackage),
 * the public catalog reads (searchCatalogListings, getCatalogListing), the install operations
 * (listEntitlements, getEntitlementPackage's statements), the package shapes they carry, and
 * the two error shapes.
 */

/** `DeviceTokenRequest.grant_type`: the only grant the device flow accepts. */
export const DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";

/** `Error` for every operation except the two OAuth token endpoints. */
export interface MarketplaceErrorBody {
  code: string;
  message: string;
  details?: { loc: (string | number)[]; message: string }[];
}

/** `OAuthError`: the protocol errors of POST /auth/device/token. */
export type OAuthErrorCode =
  | "authorization_pending"
  | "slow_down"
  | "access_denied"
  | "expired_token"
  | "invalid_grant"
  | "unsupported_grant_type";

export interface OAuthErrorBody {
  error: OAuthErrorCode | (string & {});
  error_description?: string;
}

export interface DeviceCodeRequest {
  client_id: string;
  device_name?: string;
}

export interface DeviceCode {
  /** The secret the client polls with. Never shown to the person. */
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  /** Seconds until the code expires. */
  expires_in: number;
  /** Minimum seconds between polls. */
  interval: number;
}

export interface DeviceTokenRequest {
  grant_type: typeof DEVICE_GRANT_TYPE;
  device_code: string;
  client_id?: string;
}

export interface RefreshRequest {
  refresh_token: string;
}

export interface Token {
  access_token: string;
  refresh_token: string;
  token_type: "Bearer";
  /** Seconds until the access token expires. */
  expires_in: number;
  /** Seconds until the refresh token expires. */
  refresh_expires_in: number;
  account_id: string;
}

/**
 * A `Token` as the page sees it: the same answer without its two secrets. Not a contract shape;
 * derived from `Token`, and the only form of a token answer this app ever reads. Whoever made the
 * request keeps the pair (the desktop's main process in its vault, or the browser-dev transport in
 * memory) and answers this instead.
 */
export type TokenSummary = Omit<Token, "access_token" | "refresh_token">;

export type Role = "buyer" | "creator";

export interface Account {
  id: string;
  email: string;
  display_name: string;
  roles: Role[];
  email_verified: boolean;
  created_at: string;
  creator_id: string | null;
}

export interface Session {
  session_id: string;
  account: Account;
  device_name: string | null;
  created_at: string;
  access_token_expires_at: string;
  refresh_token_expires_at: string;
}

/** A response did not have the shape the contract promises. */
export class ContractShapeError extends Error {
  constructor(what: string) {
    super(`The marketplace answered with an unexpected ${what}.`);
    this.name = "ContractShapeError";
  }
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ContractShapeError(what);
  return value as Record<string, unknown>;
}

function text(value: Record<string, unknown>, key: string, what: string): string {
  const field = value[key];
  if (typeof field !== "string" || !field) throw new ContractShapeError(what);
  return field;
}

/** A contract string with no minimum length: present and a string, but possibly empty. */
function textAllowingEmpty(value: Record<string, unknown>, key: string, what: string): string {
  const field = value[key];
  if (typeof field !== "string") throw new ContractShapeError(what);
  return field;
}

function positiveInt(value: Record<string, unknown>, key: string, what: string): number {
  const field = value[key];
  if (typeof field !== "number" || !Number.isFinite(field) || field < 1) throw new ContractShapeError(what);
  return field;
}

export function parseDeviceCode(value: unknown): DeviceCode {
  const body = record(value, "device code");
  return {
    device_code: text(body, "device_code", "device code"),
    user_code: text(body, "user_code", "device code"),
    verification_uri: text(body, "verification_uri", "device code"),
    verification_uri_complete: text(body, "verification_uri_complete", "device code"),
    expires_in: positiveInt(body, "expires_in", "device code"),
    interval: positiveInt(body, "interval", "device code"),
  };
}

export function parseToken(value: unknown): Token {
  const body = record(value, "token");
  if (body.token_type !== "Bearer") throw new ContractShapeError("token");
  return {
    access_token: text(body, "access_token", "token"),
    refresh_token: text(body, "refresh_token", "token"),
    token_type: "Bearer",
    expires_in: positiveInt(body, "expires_in", "token"),
    refresh_expires_in: positiveInt(body, "refresh_expires_in", "token"),
    account_id: text(body, "account_id", "token"),
  };
}

/** A token answer without its secrets. A body that still carries one is refused, not read. */
export function parseTokenSummary(value: unknown): TokenSummary {
  const body = record(value, "token");
  if ("access_token" in body || "refresh_token" in body) throw new ContractShapeError("token");
  if (body.token_type !== "Bearer") throw new ContractShapeError("token");
  return {
    token_type: "Bearer",
    expires_in: positiveInt(body, "expires_in", "token"),
    refresh_expires_in: positiveInt(body, "refresh_expires_in", "token"),
    account_id: text(body, "account_id", "token"),
  };
}

export function parseAccount(value: unknown): Account {
  const body = record(value, "account");
  const roles = body.roles;
  if (!Array.isArray(roles)) throw new ContractShapeError("account");
  return {
    id: text(body, "id", "account"),
    email: text(body, "email", "account"),
    display_name: typeof body.display_name === "string" ? body.display_name : "",
    roles: roles.filter((role): role is Role => role === "buyer" || role === "creator"),
    email_verified: body.email_verified === true,
    created_at: text(body, "created_at", "account"),
    creator_id: typeof body.creator_id === "string" ? body.creator_id : null,
  };
}

export function parseSession(value: unknown): Session {
  const body = record(value, "session");
  return {
    session_id: text(body, "session_id", "session"),
    account: parseAccount(body.account),
    device_name: typeof body.device_name === "string" ? body.device_name : null,
    created_at: text(body, "created_at", "session"),
    access_token_expires_at: text(body, "access_token_expires_at", "session"),
    refresh_token_expires_at: text(body, "refresh_token_expires_at", "session"),
  };
}

/** An `OAuthError` body, or null when the body is not one. */
export function parseOAuthError(value: unknown): OAuthErrorBody | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (typeof body.error !== "string" || !body.error) return null;
  return {
    error: body.error,
    error_description: typeof body.error_description === "string" ? body.error_description : undefined,
  };
}

/** An `Error` body, or null when the body is not one. */
export function parseErrorBody(value: unknown): MarketplaceErrorBody | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (typeof body.code !== "string" || typeof body.message !== "string") return null;
  return { code: body.code, message: body.message };
}

// --------------------------------------------------------------------------- publish and install

/** `Category`: the catalog's fixed shelf list. */
export type Category =
  | "programming"
  | "data-ai"
  | "design"
  | "business"
  | "languages"
  | "mathematics"
  | "science"
  | "humanities"
  | "other";

/** `Level`. */
export type Level = "beginner" | "intermediate" | "advanced";

/** `DurationBucket`. */
export type DurationBucket = "short" | "medium" | "long";

/** `Sort` for `searchCatalogListings`. */
export type CatalogSort = "relevance" | "newest" | "rating" | "duration_asc" | "duration_desc";

/** One `OutlineItem`. */
export interface OutlineItem {
  title: string;
  duration_minutes: number;
}

/**
 * `ListingSubmission` (`submitListing`'s body). `release_id` is the caller's own release of the
 * course (`CourseId`'s twin): submitting creates the marketplace release the package upload then
 * attaches to, so a local course publishes under its local release id.
 */
export interface ListingSubmission {
  release_id: string;
  release_version?: string;
  title: string;
  summary: string;
  description?: string;
  category: Category;
  language: string;
  level: Level;
  topics?: string[];
  duration_minutes: number;
  outline?: OutlineItem[];
  allow_export: boolean;
}

/** `Moderation`: a listing's moderation state, as the owner sees it. */
export interface Moderation {
  state: "pending" | "approved" | "rejected";
  reason: string | null;
  decided_at: string | null;
}

/** `OwnerListing`: the creator's view of a listing, in any status. */
export interface OwnerListing {
  id: string;
  course_id: string;
  release_id: string;
  release_version: string;
  status: "pending" | "published" | "rejected" | "withdrawn";
  moderation: Moderation;
  allow_export: boolean;
  title: string;
  summary: string;
  description: string;
  category: Category;
  language: string;
  level: Level;
  topics: string[];
  duration_minutes: number;
  outline: OutlineItem[];
  created_at: string;
  updated_at: string;
  published_at: string | null;
  withdrawn_at: string | null;
}

/** `PackageLicense`: the permissions a package carries, as the local importer reads them. */
export interface PackageLicense {
  identifier: string;
  allow_export: boolean;
  allow_edit: boolean;
  allow_remix: boolean;
  attribution: string | string[];
}

/** `PackageFile`: one entry's checksum record in the manifest's `files`. */
export interface PackageFile {
  sha256: string;
  size_bytes: number;
}

/**
 * `CoursePackageManifest`: `manifest.json` inside a `.coursepkg`. v1 holds no asset binaries, so
 * `assets` is empty and `files` names only `course.json`; the shape is still parsed in full, so a
 * package this build will not import is refused here rather than at the local importer.
 */
export interface CoursePackageManifest {
  format: "coursepkg";
  version: 1;
  course_path: "course.json";
  license: PackageLicense;
  provenance: Record<string, unknown>;
  assets: { id: string; path: string; mime_type: string; license: PackageLicense }[];
  files: Record<string, PackageFile>;
}

/** `StoredPackage`: a release's package as stored (`uploadReleasePackage`, `buildReleasePackage`). */
export interface StoredPackage {
  package_id: string;
  release_id: string;
  sha256: string;
  size_bytes: number;
  manifest: CoursePackageManifest;
}

/** `Rating`: a read-only aggregate. `average` is null while there are no ratings. */
export interface Rating {
  average: number | null;
  count: number;
}

/** `CreatorSummary`. */
export interface CreatorSummary {
  id: string;
  display_name: string;
}

/** `Listing`: a published listing, as shown in lists. */
export interface Listing {
  id: string;
  title: string;
  summary: string;
  category: Category;
  language: string;
  level: Level;
  topics: string[];
  duration_minutes: number;
  duration_bucket: DurationBucket;
  rating: Rating;
  creator: CreatorSummary;
  published_at: string;
}

/** `ReleaseSummary`. */
export interface ReleaseSummary {
  id: string;
  version: string;
  released_at: string;
}

/** `ListingDetail`: a published listing with its description, outline and current release. */
export interface ListingDetail extends Listing {
  description: string;
  outline: OutlineItem[];
  current_release: ReleaseSummary;
}

/** `ListingPage`: one page of `searchCatalogListings`. */
export interface ListingPage {
  items: Listing[];
  next_cursor: string | null;
  total: number;
}

/** The filters of `searchCatalogListings`; every given filter must match. */
export interface CatalogSearch {
  q?: string;
  category?: Category;
  language?: string;
  topic?: string;
  level?: Level;
  duration?: DurationBucket;
  rating?: number;
  sort?: CatalogSort;
  cursor?: string;
  limit?: number;
}

/** `Entitlement`: the right of an account to install a listing; one row of the buyer's library. */
export interface Entitlement {
  id: string;
  account_id: string;
  listing_id: string;
  release_id: string;
  status: "active" | "revoked";
  source: "grant" | "free";
  granted_at: string;
  expires_at: string | null;
  listing: Listing;
}

/** `EntitlementPage`. */
export interface EntitlementPage {
  items: Entitlement[];
  next_cursor: string | null;
}

/** `Signature`: an Ed25519 signature over the canonical JSON of its object, `signature` removed. */
export interface Signature {
  algorithm: "ed25519";
  key_id: string;
  value: string;
}

/** `PackageStatement`: the service's signed statement that these bytes are this release's package. */
export interface PackageStatement {
  package_id: string;
  release_id: string;
  sha256: string;
  size_bytes: number;
  signature: Signature;
}

/** `SignedEntitlement`: the signed statement that an account may install this release. */
export interface SignedEntitlement {
  entitlement_id: string;
  account_id: string;
  listing_id: string;
  release_id: string;
  issued_at: string;
  expires_at: string | null;
  signature: Signature;
}

/**
 * `EntitlementPackage`: the canonical signed statements about an entitlement's package, with its
 * parsed manifest. The download's `X-Package-Statement` / `X-Entitlement-Statement` headers are a
 * side channel; this operation wins if the two ever disagree.
 */
export interface EntitlementPackage {
  package: PackageStatement;
  manifest: CoursePackageManifest;
  entitlement: SignedEntitlement;
}

function nullableText(value: Record<string, unknown>, key: string, what: string): string | null {
  const field = value[key];
  if (field === null || field === undefined) return null;
  if (typeof field !== "string") throw new ContractShapeError(what);
  return field;
}

function nonNegativeInt(value: Record<string, unknown>, key: string, what: string): number {
  const field = value[key];
  if (typeof field !== "number" || !Number.isFinite(field) || field < 0) throw new ContractShapeError(what);
  return field;
}

function flag(value: Record<string, unknown>, key: string, what: string): boolean {
  const field = value[key];
  if (typeof field !== "boolean") throw new ContractShapeError(what);
  return field;
}

function textList(value: Record<string, unknown>, key: string, what: string): string[] {
  const field = value[key];
  if (!Array.isArray(field) || field.some(item => typeof item !== "string")) throw new ContractShapeError(what);
  return field as string[];
}

function parseOutline(value: unknown, what: string): OutlineItem[] {
  if (!Array.isArray(value)) throw new ContractShapeError(what);
  return value.map(item => {
    const body = record(item, what);
    return { title: text(body, "title", what), duration_minutes: positiveInt(body, "duration_minutes", what) };
  });
}

function parseLicense(value: unknown, what: string): PackageLicense {
  const body = record(value, what);
  const attribution = body.attribution;
  if (typeof attribution !== "string" && !(Array.isArray(attribution) && attribution.every(item => typeof item === "string"))) {
    throw new ContractShapeError(what);
  }
  return {
    identifier: text(body, "identifier", what),
    allow_export: flag(body, "allow_export", what),
    allow_edit: flag(body, "allow_edit", what),
    allow_remix: flag(body, "allow_remix", what),
    attribution: attribution as string | string[],
  };
}

export function parseCoursePackageManifest(value: unknown): CoursePackageManifest {
  const what = "package manifest";
  const body = record(value, what);
  if (body.format !== "coursepkg" || body.version !== 1 || body.course_path !== "course.json") throw new ContractShapeError(what);
  const assets = body.assets;
  if (!Array.isArray(assets)) throw new ContractShapeError(what);
  const filesBody = record(body.files, what);
  const files: Record<string, PackageFile> = {};
  for (const [name, entry] of Object.entries(filesBody)) {
    const file = record(entry, what);
    files[name] = { sha256: text(file, "sha256", what), size_bytes: nonNegativeInt(file, "size_bytes", what) };
  }
  return {
    format: "coursepkg",
    version: 1,
    course_path: "course.json",
    license: parseLicense(body.license, what),
    provenance: record(body.provenance, what),
    assets: assets.map(item => {
      const asset = record(item, what);
      return {
        id: text(asset, "id", what),
        path: text(asset, "path", what),
        mime_type: text(asset, "mime_type", what),
        license: parseLicense(asset.license, what),
      };
    }),
    files,
  };
}

export function parseStoredPackage(value: unknown): StoredPackage {
  const what = "stored package";
  const body = record(value, what);
  return {
    package_id: text(body, "package_id", what),
    release_id: text(body, "release_id", what),
    sha256: text(body, "sha256", what),
    size_bytes: nonNegativeInt(body, "size_bytes", what),
    manifest: parseCoursePackageManifest(body.manifest),
  };
}

export function parseOwnerListing(value: unknown): OwnerListing {
  const what = "listing";
  const body = record(value, what);
  const moderation = record(body.moderation, what);
  const state = moderation.state;
  if (state !== "pending" && state !== "approved" && state !== "rejected") throw new ContractShapeError(what);
  const status = body.status;
  if (status !== "pending" && status !== "published" && status !== "rejected" && status !== "withdrawn") throw new ContractShapeError(what);
  return {
    id: text(body, "id", what),
    course_id: text(body, "course_id", what),
    release_id: text(body, "release_id", what),
    release_version: text(body, "release_version", what),
    status,
    moderation: {
      state,
      reason: nullableText(moderation, "reason", what),
      decided_at: nullableText(moderation, "decided_at", what),
    },
    allow_export: flag(body, "allow_export", what),
    title: text(body, "title", what),
    summary: text(body, "summary", what),
    description: typeof body.description === "string" ? body.description : "",
    category: text(body, "category", what) as Category,
    language: text(body, "language", what),
    level: text(body, "level", what) as Level,
    topics: textList(body, "topics", what),
    duration_minutes: positiveInt(body, "duration_minutes", what),
    outline: parseOutline(body.outline, what),
    created_at: text(body, "created_at", what),
    updated_at: text(body, "updated_at", what),
    published_at: nullableText(body, "published_at", what),
    withdrawn_at: nullableText(body, "withdrawn_at", what),
  };
}

function parseListing(value: unknown, what: string): Listing {
  const body = record(value, what);
  const rating = record(body.rating, what);
  const creator = record(body.creator, what);
  const average = rating.average;
  if (average !== null && (typeof average !== "number" || !Number.isFinite(average))) throw new ContractShapeError(what);
  return {
    id: text(body, "id", what),
    title: text(body, "title", what),
    summary: text(body, "summary", what),
    category: text(body, "category", what) as Category,
    language: text(body, "language", what),
    level: text(body, "level", what) as Level,
    topics: textList(body, "topics", what),
    duration_minutes: positiveInt(body, "duration_minutes", what),
    duration_bucket: text(body, "duration_bucket", what) as DurationBucket,
    rating: { average: average as number | null, count: nonNegativeInt(rating, "count", what) },
    creator: { id: text(creator, "id", what), display_name: text(creator, "display_name", what) },
    published_at: text(body, "published_at", what),
  };
}

export function parseListingPage(value: unknown): ListingPage {
  const what = "listing page";
  const body = record(value, what);
  if (!Array.isArray(body.items)) throw new ContractShapeError(what);
  return {
    items: body.items.map(item => parseListing(item, what)),
    next_cursor: nullableText(body, "next_cursor", what),
    total: nonNegativeInt(body, "total", what),
  };
}

export function parseListingDetail(value: unknown): ListingDetail {
  const what = "listing detail";
  const listing = parseListing(value, what);
  const body = record(value, what);
  const release = record(body.current_release, what);
  return {
    ...listing,
    // The contract types description as a plain string; a listing submitted without one
    // (the publish form sends none) reads back as "" and must still parse.
    description: textAllowingEmpty(body, "description", what),
    outline: parseOutline(body.outline, what),
    current_release: {
      id: text(release, "id", what),
      version: text(release, "version", what),
      released_at: text(release, "released_at", what),
    },
  };
}

export function parseEntitlementPage(value: unknown): EntitlementPage {
  const what = "entitlement page";
  const body = record(value, what);
  if (!Array.isArray(body.items)) throw new ContractShapeError(what);
  return {
    items: body.items.map(item => {
      const row = record(item, what);
      return {
        id: text(row, "id", what),
        account_id: text(row, "account_id", what),
        listing_id: text(row, "listing_id", what),
        release_id: text(row, "release_id", what),
        status: text(row, "status", what) as Entitlement["status"],
        source: text(row, "source", what) as Entitlement["source"],
        granted_at: text(row, "granted_at", what),
        expires_at: nullableText(row, "expires_at", what),
        listing: parseListing(row.listing, what),
      };
    }),
    next_cursor: nullableText(body, "next_cursor", what),
  };
}

function parseSignature(value: unknown, what: string): Signature {
  const body = record(value, what);
  if (body.algorithm !== "ed25519") throw new ContractShapeError(what);
  return { algorithm: "ed25519", key_id: text(body, "key_id", what), value: text(body, "value", what) };
}

export function parseEntitlementPackage(value: unknown): EntitlementPackage {
  const what = "entitlement package statements";
  const body = record(value, what);
  const pkg = record(body.package, what);
  const entitlement = record(body.entitlement, what);
  return {
    package: {
      package_id: text(pkg, "package_id", what),
      release_id: text(pkg, "release_id", what),
      sha256: text(pkg, "sha256", what),
      size_bytes: nonNegativeInt(pkg, "size_bytes", what),
      signature: parseSignature(pkg.signature, what),
    },
    manifest: parseCoursePackageManifest(body.manifest),
    entitlement: {
      entitlement_id: text(entitlement, "entitlement_id", what),
      account_id: text(entitlement, "account_id", what),
      listing_id: text(entitlement, "listing_id", what),
      release_id: text(entitlement, "release_id", what),
      issued_at: text(entitlement, "issued_at", what),
      expires_at: nullableText(entitlement, "expires_at", what),
      signature: parseSignature(entitlement.signature, what),
    },
  };
}
