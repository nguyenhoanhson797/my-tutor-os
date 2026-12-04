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
  DEVICE_GRANT_TYPE,
  parseAccount,
  parseDeviceCode,
  parseErrorBody,
  parseOAuthError,
  parseSession,
  parseTokenSummary,
  type Account,
  type DeviceCode,
  type DeviceCodeRequest,
  type DeviceTokenRequest,
  type Session,
} from "./contract";
import {
  isTransientMarketplaceError,
  MarketplaceHttpError,
  MarketplaceSignedOutError,
  type SignedOutReason,
} from "./errors";
import type { SessionStamp, TokenStore } from "./token-store";
import { isMarketplacePath, type MarketplaceProblem, type MarketplaceTransport, type TransportAuth, type TransportReply } from "./transport";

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
    return transport.send(path, { method: (init.method ?? "GET").toUpperCase(), body: init.body, signal: init.signal, auth });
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
    async hasTokens() {
      return (await current()) !== null;
    },
    async signOut() {
      epoch++;
      held = null;
      refreshing = null;
      await store.clear();
    },
    publicFetch: async (path, init = {}) => asReply(await send(path, init, "none")),
    authorizedFetch,
    onSignedOut(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
