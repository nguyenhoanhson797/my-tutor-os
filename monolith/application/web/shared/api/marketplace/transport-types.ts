/**
 * The marketplace transport's interface and the two rules every transport shares. See transport.ts
 * for how one is chosen. Nothing here carries a credential: a request says how it is authorised,
 * never with what, and an answer is a status and a parsed body.
 */
import type { TokenStore } from "./token-store";

/**
 * How a request is authorised:
 * - `none`: no Authorization header (the device flow's first two calls, public reads);
 * - `session`: the transport adds the current access token;
 * - `refresh`: POST /auth/refresh, with the refresh token taken from the session. The caller's body
 *   is ignored.
 */
export type TransportAuth = "none" | "session" | "refresh";

export interface TransportRequest {
  method?: string;
  body?: unknown;
  /** Stops waiting; it does not travel to the desktop's main process. */
  signal?: AbortSignal;
  auth: TransportAuth;
}

/** An HTTP answer, whatever its status. A failure with no answer at all is a MarketplaceNetworkError. */
export interface TransportReply {
  status: number;
  json: unknown;
  retryAfterSeconds: number | null;
}

/** Why the marketplace is off for this build. */
export type MarketplaceProblem = "unset" | "invalid" | "insecure";

export interface MarketplaceTransport {
  readonly kind: "fetch" | "desktop";
  /** The session this transport keeps: its timing and who holds the strings. */
  readonly store: TokenStore;
  status(): Promise<{ problem: MarketplaceProblem | null }>;
  /** `path` is relative to the marketplace's `/api/v1` and starts with `/`. */
  send(path: string, request: TransportRequest): Promise<TransportReply>;
}

/** An API path may only extend the marketplace origin: it cannot name another host. */
export function isMarketplacePath(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("//") && !/[\\#]/.test(path);
}

/** True inside the desktop shell: its window identifies itself as Electron. */
export function inDesktopShell(): boolean {
  return typeof navigator !== "undefined" && /electron/i.test(navigator.userAgent);
}

