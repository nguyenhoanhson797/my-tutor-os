/**
 * The marketplace client: its own base URL, its own bearer tokens, its own error handling.
 *
 * This is a second, separate identity beside the local product's. It shares nothing with
 * `platform.ts` / `client.ts` (the local API helpers) and must never be wired into them:
 *
 * - Every request goes to the marketplace origin with `credentials: "omit"`, so the browser never
 *   attaches the local session cookie (or any other cookie) to a marketplace host, and no local
 *   CSRF or tenant header is ever built here.
 * - The only credential is `Authorization: Bearer <marketplace access token>`, read from the
 *   token store. Nothing in this module reads or writes a local request.
 * - The access token is refreshed before it expires, or once after a 401, and the request is then
 *   retried exactly once. A refresh the service refuses forgets the tokens and signs out; it never
 *   loops. Refresh tokens rotate, so concurrent refreshes share one request.
 */
import {
  DEVICE_GRANT_TYPE,
  parseAccount,
  parseDeviceCode,
  parseErrorBody,
  parseOAuthError,
  parseSession,
  parseToken,
  type Account,
  type DeviceCode,
  type DeviceCodeRequest,
  type DeviceTokenRequest,
  type RefreshRequest,
  type Session,
  type Token,
} from "./contract";
import {
  isTransientMarketplaceError,
  MarketplaceHttpError,
  MarketplaceNetworkError,
  MarketplaceSignedOutError,
  type SignedOutReason,
} from "./errors";
import type { MarketplaceTokens, TokenStore } from "./token-store";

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
  /** The marketplace origin; the client appends `/api/v1`. */
  baseUrl: string;
  store: TokenStore;
  /** Identifies this app to the service (`DeviceCodeRequest.client_id`), e.g. `mytutoros-desktop`. */
  clientId: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface MarketplaceRequestInit {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export interface MarketplaceClient {
  readonly baseUrl: string;
  readonly store: TokenStore;
  requestDeviceCode(deviceName?: string, signal?: AbortSignal): Promise<DeviceCode>;
  /** One poll. On approval the tokens are stored before this resolves. */
  pollDeviceToken(deviceCode: string, signal?: AbortSignal): Promise<DevicePollResult>;
  getSession(signal?: AbortSignal): Promise<Session>;
  getMe(signal?: AbortSignal): Promise<Account>;
  hasTokens(): Promise<boolean>;
  /** Forgets the tokens. v1 has no revoke operation, so the service is not told. */
  signOut(): Promise<void>;
  /** A request that needs no sign-in (public reads). Never carries a token. */
  publicFetch(path: string, init?: MarketplaceRequestInit): Promise<Response>;
  /** A signed-in request, with refresh-and-retry-once. For marketplace code only. */
  authorizedFetch(path: string, init?: MarketplaceRequestInit): Promise<Response>;
  /** Called when the client ended the session itself (refresh refused). */
  onSignedOut(listener: (reason: SignedOutReason) => void): () => void;
}

function retryAfter(response: Response): number | null {
  const raw = response.headers.get("Retry-After");
  if (!raw) return null;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

async function failure(response: Response): Promise<MarketplaceHttpError> {
  const body: unknown = await response.json().catch(() => null);
  const oauth = parseOAuthError(body);
  if (oauth) {
    return new MarketplaceHttpError(response.status, oauth.error, oauth.error_description || oauth.error, retryAfter(response));
  }
  const error = parseErrorBody(body);
  if (error) return new MarketplaceHttpError(response.status, error.code, error.message, retryAfter(response));
  return new MarketplaceHttpError(response.status, `http_${response.status}`, "The marketplace could not complete this request.", retryAfter(response));
}

export function createMarketplaceClient(options: MarketplaceClientOptions): MarketplaceClient {
  const { baseUrl, store, clientId } = options;
  const now = options.now ?? Date.now;
  const listeners = new Set<(reason: SignedOutReason) => void>();
  // The tokens this client works with. `undefined` until first read from the store.
  let held: MarketplaceTokens | null | undefined;
  let refreshing: Promise<MarketplaceTokens> | null = null;
  // Bumped whenever the session ends, so a refresh already in flight cannot bring the tokens back.
  let epoch = 0;

  async function send(path: string, init: MarketplaceRequestInit, bearer: string | null): Promise<Response> {
    // The path only ever extends the marketplace origin: it cannot name another host.
    if (!path.startsWith("/") || path.startsWith("//") || /[\\#]/.test(path)) throw new Error("Expected a marketplace API path");
    const headers = new Headers({ Accept: "application/json", ...init.headers });
    if (init.body !== undefined) headers.set("Content-Type", "application/json");
    if (bearer) headers.set("Authorization", `Bearer ${bearer}`);
    else headers.delete("Authorization");
    const fetcher = options.fetchImpl ?? globalThis.fetch;
    try {
      return await fetcher.call(globalThis, `${baseUrl}/api/v1${path}`, {
        method: (init.method ?? "GET").toUpperCase(),
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        // Never the local session cookie, or any cookie: the marketplace identity is bearer-only.
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: init.signal,
      });
    } catch (cause) {
      throw new MarketplaceNetworkError({ cause });
    }
  }

  async function current(): Promise<MarketplaceTokens | null> {
    if (held === undefined) held = await store.load();
    return held;
  }

  async function remember(tokens: MarketplaceTokens): Promise<void> {
    held = tokens;
    await store.save(tokens);
  }

  async function forget(reason: SignedOutReason): Promise<void> {
    epoch++;
    held = null;
    await store.clear();
    listeners.forEach(listener => listener(reason));
  }

  function fromToken(token: Token): MarketplaceTokens {
    const at = now();
    return {
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      accessExpiresAt: at + token.expires_in * 1000,
      refreshExpiresAt: at + token.refresh_expires_in * 1000,
      accountId: token.account_id,
    };
  }

  /** Exchange the refresh token. Concurrent callers share one request: refresh tokens rotate. */
  function refresh(tokens: MarketplaceTokens): Promise<MarketplaceTokens> {
    if (refreshing) return refreshing;
    const started = epoch;
    const run = (async () => {
      const body: RefreshRequest = { refresh_token: tokens.refreshToken };
      const response = await send("/auth/refresh", { method: "POST", body }, null);
      if (response.ok) {
        const next = fromToken(parseToken(await response.json().catch(() => null)));
        // Signed out while this was in flight: drop the new pair instead of resurrecting the session.
        if (started !== epoch) throw new MarketplaceSignedOutError("no-session");
        await remember(next);
        return next;
      }
      const error = await failure(response);
      // Throttled or unavailable says nothing about the tokens: keep them and let the caller retry later.
      if (isTransientMarketplaceError(error)) throw error;
      await forget("session-rejected");
      throw new MarketplaceSignedOutError("session-rejected");
    })();
    refreshing = run;
    const clear = () => { if (refreshing === run) refreshing = null; };
    run.then(clear, clear);
    return run;
  }

  /** The tokens to send now: refreshed first when the access token is about to expire. */
  async function usable(): Promise<MarketplaceTokens> {
    const tokens = await current();
    if (!tokens) throw new MarketplaceSignedOutError("no-session");
    if (tokens.refreshExpiresAt <= now()) {
      await forget("session-expired");
      throw new MarketplaceSignedOutError("session-expired");
    }
    if (tokens.accessExpiresAt - REFRESH_SKEW_MS <= now()) return refresh(tokens);
    return tokens;
  }

  /** After a 401: the tokens to retry with, refreshing only if nobody else already has. */
  async function afterRejection(rejected: MarketplaceTokens): Promise<MarketplaceTokens> {
    if (refreshing) return refreshing;
    const latest = await current();
    if (!latest) throw new MarketplaceSignedOutError("no-session");
    if (latest.accessToken !== rejected.accessToken) return latest;
    return refresh(latest);
  }

  async function authorizedFetch(path: string, init: MarketplaceRequestInit = {}): Promise<Response> {
    const tokens = await usable();
    const first = await send(path, init, tokens.accessToken);
    if (first.status !== 401) return first;
    const renewed = await afterRejection(tokens);
    const second = await send(path, init, renewed.accessToken);
    if (second.status !== 401) return second;
    // A token minted a moment ago was refused too: this session is not usable. Stop here.
    await forget("session-rejected");
    throw new MarketplaceSignedOutError("session-rejected");
  }

  async function json<T>(response: Response, parse: (value: unknown) => T): Promise<T> {
    if (!response.ok) throw await failure(response);
    return parse(await response.json().catch(() => null));
  }

  return {
    baseUrl,
    store,
    async requestDeviceCode(deviceName, signal) {
      const body: DeviceCodeRequest = { client_id: clientId, ...(deviceName ? { device_name: deviceName } : {}) };
      return json(await send("/auth/device/code", { method: "POST", body, signal }, null), parseDeviceCode);
    },
    async pollDeviceToken(deviceCode, signal) {
      const body: DeviceTokenRequest = { grant_type: DEVICE_GRANT_TYPE, device_code: deviceCode, client_id: clientId };
      const started = epoch;
      const response = await send("/auth/device/token", { method: "POST", body, signal }, null);
      if (response.ok) {
        const approved = fromToken(parseToken(await response.json().catch(() => null)));
        // Signed out (or cancelled) while this poll was in flight: do not keep what it brought back.
        if (started !== epoch) throw new MarketplaceSignedOutError("no-session");
        await remember(approved);
        return { status: "approved" };
      }
      const error = await failure(response);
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
    getSession: async signal => json(await authorizedFetch("/auth/session", { signal }), parseSession),
    getMe: async signal => json(await authorizedFetch("/auth/me", { signal }), parseAccount),
    async hasTokens() {
      return (await current()) !== null;
    },
    async signOut() {
      epoch++;
      held = null;
      refreshing = null;
      await store.clear();
    },
    publicFetch: (path, init = {}) => send(path, init, null),
    authorizedFetch,
    onSignedOut(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
