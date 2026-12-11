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
  /**
   * Raw bytes for a binary operation (`uploadReleasePackage`): the `.coursepkg` itself, sent
   * unchanged. Mutually exclusive with `body`; a transport derives the digest header from the
   * bytes and never lets the page name a header.
   */
  binaryBody?: Uint8Array;
  /**
   * The caller's claimed lowercase SHA-256 of `binaryBody`. A transport recomputes the digest
   * from the bytes and refuses a mismatch before any network call.
   */
  binarySha256?: string;
  /** The `Idempotency-Key` header's value, for the one operation that accepts it. */
  idempotencyKey?: string;
  /** The answer is package bytes (`getEntitlementPackage`), not JSON: it arrives in `bytes`. */
  expectBinary?: boolean;
}

/** An HTTP answer, whatever its status. A failure with no answer at all is a MarketplaceNetworkError. */
export interface TransportReply {
  status: number;
  json: unknown;
  retryAfterSeconds: number | null;
  /** The package bytes of a binary answer (`expectBinary`); null or absent for every JSON answer. */
  bytes?: Uint8Array | null;
}

/** The contract's package ceiling: a body above 32 MiB is `413 payload_too_large`. */
export const MAX_PACKAGE_BYTES = 33_554_432;

const SHA256_HEX = /^[0-9a-f]{64}$/;

/** True when the value is a lowercase hex SHA-256, the contract's digest form. */
export function isSha256Hex(value: string): boolean {
  return SHA256_HEX.test(value);
}

/** The lowercase hex SHA-256 of bytes, by WebCrypto. The one digest every transport agrees on. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("This build cannot digest a package.");
  const digest = await subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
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

