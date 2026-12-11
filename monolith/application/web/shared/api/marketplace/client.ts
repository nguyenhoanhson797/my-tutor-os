/**
 * The marketplace client: its own transport, its own bearer session, its own error handling.
 *
 * This is a second, separate identity beside the local product's. It shares nothing with
 * `platform.ts` / `client.ts` (the local API helpers) and must never be wired into them:
 *
 * - Every request goes to the marketplace origin through a `MarketplaceTransport` (transport.ts),
 *   which never attaches the local session cookie (or any other cookie), and no local CSRF or
 *   tenant header is ever built here.
 * - The client never sees a token. It says how a request is authorised (`none`, `session`,
 *   `refresh`) and the transport, which keeps the session, adds the bearer; a token answer comes
 *   back already reduced to its timing. What the client keeps is a `SessionStamp`: whose session it
 *   is and when it lapses.
 * - The session is refreshed before it expires, or once after a 401, and the request is then
 *   retried exactly once. A refresh the service refuses forgets the session and signs out; it never
 *   loops. Refresh tokens rotate, so concurrent refreshes share one request.
 */
import {
  ContractShapeError,
  DEVICE_GRANT_TYPE,
  parseAccount,
  parseDeviceCode,
  parseEntitlementPackage,
  parseEntitlementPage,
  parseErrorBody,
  parseListingDetail,
  parseListingPage,
  parseOAuthError,
  parseOwnerListing,
  parseSession,
  parseStoredPackage,
  parseTokenSummary,
  type Account,
  type CatalogSearch,
  type DeviceCode,
  type DeviceCodeRequest,
  type DeviceTokenRequest,
  type EntitlementPackage,
  type EntitlementPage,
  type ListingDetail,
  type ListingPage,
  type ListingSubmission,
  type OwnerListing,
  type Session,
  type StoredPackage,
} from "./contract";
import {
  isTransientMarketplaceError,
  MarketplaceHttpError,
  MarketplaceSignedOutError,
  type SignedOutReason,
} from "./errors";
import type { SessionStamp, TokenStore } from "./token-store";
import { isMarketplacePath, type MarketplaceProblem, type MarketplaceTransport, type TransportAuth, type TransportReply } from "./transport";
import { MAX_PACKAGE_BYTES, sha256Hex } from "./transport-types";

/** Refresh when the access token has less than this left, so a request is not sent already stale. */
const REFRESH_SKEW_MS = 30_000;

/** One poll of POST /auth/device/token, reduced to what a caller decides on. */
export type DevicePollResult =
  | { status: "approved" }
  | { status: "pending" }
  | { status: "slow_down" }
  | { status: "denied" }
  | { status: "expired" }
  | { status: "invalid" };

export interface MarketplaceClientOptions {
  /** How requests leave the page. Chosen once, where the client is built (transport.ts). */
  transport: MarketplaceTransport;
  /** Identifies this app to the service (`DeviceCodeRequest.client_id`), e.g. `mytutoros-desktop`. */
  clientId: string;
  now?: () => number;
}

export interface MarketplaceRequestInit {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  /** Raw package bytes for the one binary operation; never travels with a JSON `body`. */
  binaryBody?: Uint8Array;
  /** The claimed digest of `binaryBody`; the transport recomputes it from the bytes. */
  binarySha256?: string;
  idempotencyKey?: string;
  /** Ask for the answer's bytes (a package download) instead of its parsed body. */
  expectBinary?: boolean;
}

/** A marketplace answer: its status, its parsed body and any Retry-After. Never a header, never a token. */
export interface MarketplaceReply extends TransportReply {
  ok: boolean;
}

export interface MarketplaceClient {
  readonly store: TokenStore;
  /** Whether the marketplace is on for this build, and if not, why. */
  availability(): Promise<MarketplaceProblem | null>;
  requestDeviceCode(deviceName?: string, signal?: AbortSignal): Promise<DeviceCode>;
  /** One poll. On approval the session is kept by the transport before this resolves. */
  pollDeviceToken(deviceCode: string, signal?: AbortSignal): Promise<DevicePollResult>;
  getSession(signal?: AbortSignal): Promise<Session>;
  getMe(signal?: AbortSignal): Promise<Account>;
  /** `submitListing`: create the listing (and its release) for one of the caller's courses. */
  submitListing(courseId: string, submission: ListingSubmission, signal?: AbortSignal): Promise<OwnerListing>;
  /** `getOwnerListing`: the caller's own listing, whatever its moderation state. */
  getOwnerListing(listingId: string, signal?: AbortSignal): Promise<OwnerListing>;
  /**
   * `uploadReleasePackage`: attach locally built `.coursepkg` bytes to a release the caller owns.
   * The digest is taken from the bytes here; each transport recomputes it before any network call.
   */
  uploadReleasePackage(releaseId: string, bytes: Uint8Array, options?: { idempotencyKey?: string; signal?: AbortSignal }): Promise<StoredPackage>;
  /** `buildReleasePackage`: have the service build (and keep) a release's package from the listing. */
  buildReleasePackage(releaseId: string, signal?: AbortSignal): Promise<StoredPackage>;
  /** `searchCatalogListings`: the public catalog. Never carries a token. */
  searchCatalogListings(search?: CatalogSearch, signal?: AbortSignal): Promise<ListingPage>;
  /** `getCatalogListing`: one published listing. Never carries a token. */
  getCatalogListing(listingId: string, signal?: AbortSignal): Promise<ListingDetail>;
  /** `listEntitlements`: the signed-in buyer's library. */
  listEntitlements(options?: { cursor?: string; limit?: number; signal?: AbortSignal }): Promise<EntitlementPage>;
  /** `getEntitlementPackageStatements`: the canonical signed statements about a package. */
  getEntitlementPackageStatements(entitlementId: string, signal?: AbortSignal): Promise<EntitlementPackage>;
  /** `getEntitlementPackage`: the `.coursepkg` bytes an entitlement gives access to. */
  getEntitlementPackageBytes(entitlementId: string, signal?: AbortSignal): Promise<Uint8Array>;
  hasTokens(): Promise<boolean>;
  /** Forgets the session. v1 has no revoke operation, so the service is not told. */
  signOut(): Promise<void>;
  /** A request that needs no sign-in (public reads). Never carries a token. */
  publicFetch(path: string, init?: MarketplaceRequestInit): Promise<MarketplaceReply>;
  /** A signed-in request, with refresh-and-retry-once. For marketplace code only. */
  authorizedFetch(path: string, init?: MarketplaceRequestInit): Promise<MarketplaceReply>;
  /** Called when the client ended the session itself (refresh refused). */
  onSignedOut(listener: (reason: SignedOutReason) => void): () => void;
}

function failure(reply: TransportReply): MarketplaceHttpError {
  const oauth = parseOAuthError(reply.json);
  if (oauth) {
    return new MarketplaceHttpError(reply.status, oauth.error, oauth.error_description || oauth.error, reply.retryAfterSeconds);
  }
  const error = parseErrorBody(reply.json);
  if (error) return new MarketplaceHttpError(reply.status, error.code, error.message, reply.retryAfterSeconds);
  return new MarketplaceHttpError(reply.status, `http_${reply.status}`, "The marketplace could not complete this request.", reply.retryAfterSeconds);
}

const succeeded = (reply: TransportReply) => reply.status >= 200 && reply.status < 300;

export function createMarketplaceClient(options: MarketplaceClientOptions): MarketplaceClient {
  const { transport, clientId } = options;
  const store = transport.store;
  const now = options.now ?? Date.now;
  const listeners = new Set<(reason: SignedOutReason) => void>();
  // The session this client works with. `undefined` until first read from the store. A refresh
  // replaces the object, so identity tells "has the session been renewed since I read it".
  let held: SessionStamp | null | undefined;
  let refreshing: Promise<SessionStamp> | null = null;
  // Bumped whenever the session ends, so a refresh already in flight cannot bring it back.
  let epoch = 0;

  async function send(path: string, init: MarketplaceRequestInit, auth: TransportAuth): Promise<TransportReply> {
    if (!isMarketplacePath(path)) throw new Error("Expected a marketplace API path");
    return transport.send(path, {
      method: (init.method ?? "GET").toUpperCase(),
      body: init.body,
      signal: init.signal,
      auth,
      binaryBody: init.binaryBody,
      binarySha256: init.binarySha256,
      idempotencyKey: init.idempotencyKey,
      expectBinary: init.expectBinary,
    });
  }

  /** A path with its given query values; the path itself is checked again in `send`. */
  function withQuery(path: string, values: Record<string, string | number | undefined>): string {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(values)) {
      if (value !== undefined && value !== "") query.set(key, String(value));
    }
    const text = query.toString();
    return text ? `${path}?${text}` : path;
  }

  /** The timing of what the store holds, and nothing else of it. */
  async function readStamp(): Promise<SessionStamp | null> {
    const loaded = await store.load();
    return loaded ? { accessExpiresAt: loaded.accessExpiresAt, refreshExpiresAt: loaded.refreshExpiresAt, accountId: loaded.accountId } : null;
  }

  async function current(): Promise<SessionStamp | null> {
    if (held === undefined) held = await readStamp();
    return held;
  }

  /** The transport has just kept a new session: read its timing. */
  async function adopt(): Promise<SessionStamp> {
    const stamp = await readStamp();
    if (!stamp) throw new MarketplaceSignedOutError("no-session");
    held = stamp;
    return stamp;
  }

  async function forget(reason: SignedOutReason): Promise<void> {
    epoch++;
    held = null;
    await store.clear();
    listeners.forEach(listener => listener(reason));
  }

  /** Exchange the refresh token (the transport holds it). Concurrent callers share one request. */
  function refresh(): Promise<SessionStamp> {
    if (refreshing) return refreshing;
    const started = epoch;
    const run = (async () => {
      const reply = await send("/auth/refresh", { method: "POST" }, "refresh");
      // Signed out while this was in flight: leave the session ended instead of resurrecting it.
      if (started !== epoch) throw new MarketplaceSignedOutError("no-session");
      if (succeeded(reply)) {
        parseTokenSummary(reply.json);
        return adopt();
      }
      const error = failure(reply);
      // Throttled or unavailable says nothing about the session: keep it and let the caller retry later.
      if (isTransientMarketplaceError(error)) throw error;
      await forget("session-rejected");
      throw new MarketplaceSignedOutError("session-rejected");
    })();
    refreshing = run;
    const clear = () => { if (refreshing === run) refreshing = null; };
    run.then(clear, clear);
    return run;
  }

  /** The session to send with now: renewed first when the access token is about to expire. */
  async function usable(): Promise<SessionStamp> {
    const stamp = await current();
    if (!stamp) throw new MarketplaceSignedOutError("no-session");
    if (stamp.refreshExpiresAt <= now()) {
      await forget("session-expired");
      throw new MarketplaceSignedOutError("session-expired");
    }
    if (stamp.accessExpiresAt - REFRESH_SKEW_MS <= now()) return refresh();
    return stamp;
  }

  /** After a 401: the session to retry with, refreshing only if nobody else already has. */
  async function afterRejection(rejected: SessionStamp): Promise<SessionStamp> {
    if (refreshing) return refreshing;
    const latest = await current();
    if (!latest) throw new MarketplaceSignedOutError("no-session");
    if (latest !== rejected) return latest;
    return refresh();
  }

  async function authorizedFetch(path: string, init: MarketplaceRequestInit = {}): Promise<MarketplaceReply> {
    const stamp = await usable();
    const first = await send(path, init, "session");
    if (first.status !== 401) return asReply(first);
    await afterRejection(stamp);
    const second = await send(path, init, "session");
    if (second.status !== 401) return asReply(second);
    // A session renewed a moment ago was refused too: it is not usable. Stop here.
    await forget("session-rejected");
    throw new MarketplaceSignedOutError("session-rejected");
  }

  function asReply(reply: TransportReply): MarketplaceReply {
    return { ...reply, ok: succeeded(reply) };
  }

  async function publicFetch(path: string, init: MarketplaceRequestInit = {}): Promise<MarketplaceReply> {
    return asReply(await send(path, init, "none"));
  }

  function parsed<T>(reply: TransportReply, parse: (value: unknown) => T): T {
    if (!succeeded(reply)) throw failure(reply);
    return parse(reply.json);
  }

  return {
    store,
    async availability() {
      return (await transport.status()).problem;
    },
    async requestDeviceCode(deviceName, signal) {
      const body: DeviceCodeRequest = { client_id: clientId, ...(deviceName ? { device_name: deviceName } : {}) };
      return parsed(await send("/auth/device/code", { method: "POST", body, signal }, "none"), parseDeviceCode);
    },
    async pollDeviceToken(deviceCode, signal) {
      const body: DeviceTokenRequest = { grant_type: DEVICE_GRANT_TYPE, device_code: deviceCode, client_id: clientId };
      const started = epoch;
      const reply = await send("/auth/device/token", { method: "POST", body, signal }, "none");
      // Signed out (or cancelled) while this poll was in flight: do not keep what it brought back.
      if (started !== epoch) throw new MarketplaceSignedOutError("no-session");
      if (succeeded(reply)) {
        parseTokenSummary(reply.json);
        await adopt();
        return { status: "approved" };
      }
      const error = failure(reply);
      if (error.status === 429) return { status: "slow_down" };
      if (error.status === 400) {
        switch (error.code) {
          case "authorization_pending": return { status: "pending" };
          case "slow_down": return { status: "slow_down" };
          case "access_denied": return { status: "denied" };
          case "expired_token": return { status: "expired" };
          case "invalid_grant": return { status: "invalid" };
        }
      }
      throw error;
    },
    getSession: async signal => parsed(await authorizedFetch("/auth/session", { signal }), parseSession),
    getMe: async signal => parsed(await authorizedFetch("/auth/me", { signal }), parseAccount),
    submitListing: async (courseId, submission, signal) =>
      parsed(await authorizedFetch(`/courses/${encodeURIComponent(courseId)}/listings`, { method: "POST", body: submission, signal }), parseOwnerListing),
    getOwnerListing: async (listingId, signal) =>
      parsed(await authorizedFetch(`/listings/${encodeURIComponent(listingId)}`, { signal }), parseOwnerListing),
    async uploadReleasePackage(releaseId, bytes, options = {}) {
      if (bytes.length > MAX_PACKAGE_BYTES) {
        throw new MarketplaceHttpError(413, "payload_too_large", "The package is larger than the marketplace accepts.");
      }
      const reply = await authorizedFetch(`/releases/${encodeURIComponent(releaseId)}/package`, {
        method: "PUT",
        binaryBody: bytes,
        binarySha256: await sha256Hex(bytes),
        idempotencyKey: options.idempotencyKey,
        signal: options.signal,
      });
      return parsed(reply, parseStoredPackage);
    },
    buildReleasePackage: async (releaseId, signal) =>
      parsed(await authorizedFetch(`/releases/${encodeURIComponent(releaseId)}/package`, { method: "POST", signal }), parseStoredPackage),
    searchCatalogListings: async (search = {}, signal) =>
      parsed(await publicFetch(withQuery("/catalog/listings", { ...search }), { signal }), parseListingPage),
    getCatalogListing: async (listingId, signal) =>
      parsed(await publicFetch(`/catalog/listings/${encodeURIComponent(listingId)}`, { signal }), parseListingDetail),
    listEntitlements: async (options = {}) =>
      parsed(await authorizedFetch(withQuery("/entitlements", { cursor: options.cursor, limit: options.limit }), { signal: options.signal }), parseEntitlementPage),
    getEntitlementPackageStatements: async (entitlementId, signal) =>
      parsed(await authorizedFetch(`/entitlements/${encodeURIComponent(entitlementId)}/package/statements`, { signal }), parseEntitlementPackage),
    async getEntitlementPackageBytes(entitlementId, signal) {
      const reply = await authorizedFetch(`/entitlements/${encodeURIComponent(entitlementId)}/package`, { signal, expectBinary: true });
      if (!reply.ok) throw failure(reply);
      if (!reply.bytes) throw new ContractShapeError("package bytes");
      return reply.bytes;
    },
    async hasTokens() {
      return (await current()) !== null;
    },
    async signOut() {
      epoch++;
      held = null;
      refreshing = null;
      await store.clear();
    },
    publicFetch,
    authorizedFetch,
    onSignedOut(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
