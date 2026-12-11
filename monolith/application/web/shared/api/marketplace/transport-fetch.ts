/**
 * The renderer transport: this page's own `fetch`, straight to the marketplace.
 *
 * BROWSER DEVELOPMENT ONLY, and only against the local stub (http://127.0.0.1:8000). It exists so the
 * marketplace client can be exercised in a plain browser tab, where there is no desktop shell. It is
 * not a production path and it must never be the chosen transport in a packaged build:
 *
 * - the packaged page's origin (a custom scheme or `null`) cannot be put on the marketplace's CORS
 *   allowlist without allowing every local file, so this would not work there anyway; and
 * - it keeps the bearer token in page JavaScript, which is exactly what the desktop's DPAPI vault
 *   and main-process transport (transport-desktop.ts) exist to prevent.
 *
 * So `createFetchTransport` refuses to be built inside the desktop shell, and the chooser
 * (transport.ts) never offers it there.
 *
 * Behaviour is otherwise the contract of every transport: every request goes to the marketplace
 * origin with `credentials: "omit"` (the local session cookie is never attached), the bearer is read
 * from the page store here and nowhere else, and a Token answer is kept in that store and returned
 * as a `TokenSummary` shape, without its two secrets, exactly as the desktop's main process does.
 */
import { parseToken } from "./contract";
import { MarketplaceNetworkError } from "./errors";
import type { PageTokenStore } from "./token-store";
import {
  inDesktopShell,
  isMarketplacePath,
  isSha256Hex,
  MAX_PACKAGE_BYTES,
  sha256Hex,
  type MarketplaceTransport,
  type TransportReply,
  type TransportRequest,
} from "./transport-types";

export interface FetchTransportOptions {
  /** The marketplace origin; `/api/v1` is appended. */
  baseUrl: string;
  store: PageTokenStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const TOKEN_PATHS = new Set(["/auth/device/token", "/auth/refresh"]);

const noSession = (): TransportReply => ({
  status: 401,
  json: { code: "no_session", message: "You are not signed in to the marketplace." },
  retryAfterSeconds: null,
});

function hasDesktopBridge(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean((window as unknown as { mytutorosDesktop?: { marketplaceTransport?: unknown } }).mytutorosDesktop?.marketplaceTransport)
  );
}

export function createFetchTransport(options: FetchTransportOptions): MarketplaceTransport {
  if (inDesktopShell() || hasDesktopBridge()) {
    throw new Error("The renderer transport is for browser development only and cannot be used in the desktop app.");
  }
  const { baseUrl, store } = options;
  const now = options.now ?? Date.now;

  return {
    kind: "fetch",
    store,
    async status() {
      return { problem: null };
    },
    async send(path, request: TransportRequest) {
      if (!isMarketplacePath(path)) throw new Error("Expected a marketplace API path");
      const method = (request.method ?? "GET").toUpperCase();
      const generation = store.generation;
      const headers = new Headers({ Accept: "application/json" });
      let body = request.body;
      // A package upload refuses before the network, exactly as the desktop's main process does:
      // the digest is recomputed from the bytes, so a claimed digest that disagrees is `bad_digest`.
      let binary: Uint8Array | undefined;
      if (request.binaryBody !== undefined) {
        binary = request.binaryBody;
        if (body !== undefined || method === "GET" || binary.length > MAX_PACKAGE_BYTES) {
          return { status: 413, json: { code: "payload_too_large", message: "The package is larger than the marketplace accepts." }, retryAfterSeconds: null };
        }
        const digest = await sha256Hex(binary);
        if ((request.binarySha256 !== undefined && !isSha256Hex(request.binarySha256)) || (request.binarySha256 !== undefined && request.binarySha256 !== digest)) {
          return { status: 422, json: { code: "bad_digest", message: "The package digest does not match its bytes." }, retryAfterSeconds: null };
        }
        headers.set("Content-Type", "application/octet-stream");
        headers.set("X-Content-Sha256", digest);
        body = undefined;
      }
      if (request.idempotencyKey !== undefined) headers.set("Idempotency-Key", request.idempotencyKey);
      if (request.auth !== "none") {
        const tokens = await store.load();
        if (!tokens) return noSession();
        if (request.auth === "session") headers.set("Authorization", `Bearer ${tokens.accessToken}`);
        else body = { refresh_token: tokens.refreshToken };
      }
      if (body !== undefined) headers.set("Content-Type", "application/json");

      let response: Response;
      try {
        const fetcher = options.fetchImpl ?? globalThis.fetch;
        response = await fetcher.call(globalThis, `${baseUrl}/api/v1${path}`, {
          method,
          headers,
          body: binary !== undefined ? (binary as BodyInit) : body === undefined ? undefined : JSON.stringify(body),
          // Never the local session cookie, or any cookie: the marketplace identity is bearer-only.
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
          referrerPolicy: "no-referrer",
          signal: request.signal,
        });
      } catch (cause) {
        throw new MarketplaceNetworkError({ cause });
      }

      const retryHeader = response.headers.get("Retry-After");
      const wait = Number(retryHeader);
      const retryAfterSeconds = retryHeader && Number.isFinite(wait) && wait >= 0 ? wait : null;
      if (request.expectBinary && response.ok) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length > MAX_PACKAGE_BYTES) {
          return { status: 413, json: { code: "payload_too_large", message: "The package is larger than this build accepts." }, retryAfterSeconds: null };
        }
        return { status: response.status, json: null, retryAfterSeconds, bytes };
      }
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok || method !== "POST" || !TOKEN_PATHS.has(path.split("?")[0])) {
        return { status: response.status, json, retryAfterSeconds };
      }

      // A Token answer: keep the pair here, hand the caller only what it needs.
      let token: ReturnType<typeof parseToken>;
      try {
        token = parseToken(json);
      } catch {
        return { status: response.status, json: null, retryAfterSeconds: null };
      }
      if (generation !== store.generation) {
        return { status: 409, json: { code: "session_cleared", message: "The sign-in ended while this request was in flight." }, retryAfterSeconds: null };
      }
      const at = now();
      await store.save({
        accessToken: token.access_token,
        refreshToken: token.refresh_token,
        accessExpiresAt: at + token.expires_in * 1000,
        refreshExpiresAt: at + token.refresh_expires_in * 1000,
        accountId: token.account_id,
      });
      return {
        status: response.status,
        json: {
          token_type: token.token_type,
          expires_in: token.expires_in,
          refresh_expires_in: token.refresh_expires_in,
          account_id: token.account_id,
        },
        retryAfterSeconds: null,
      };
    },
  };
}
