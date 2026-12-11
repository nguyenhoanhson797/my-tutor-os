/**
 * The desktop transport: the page asks, the Electron main process does the call.
 *
 * Everything that makes a marketplace request trustworthy happens on the other side of the preload
 * bridge (desktop/src/marketplace-transport.js): main holds the session in its DPAPI vault, adds the
 * bearer to the HTTPS request itself, and answers the parsed body, a typed error, or, for a token
 * answer, the token without its two secrets. This file is deliberately small and deliberately
 * ignorant: it never calls the network itself, never builds an authorization header, and has no
 * place to put a token. A test (tests/marketplace-seam.test.ts) keeps it that way by reading this
 * source.
 */
import { MarketplaceNetworkError } from "./errors";
import type { SessionStamp, TokenStorageKind, TokenStore } from "./token-store";
import type { MarketplaceProblem, MarketplaceTransport, TransportAuth, TransportReply, TransportRequest } from "./transport-types";

/** `window.mytutorosDesktop.marketplaceTokens`: three questions about the session main holds. */
export interface DesktopTokenBridge {
  /** Could a session be sealed on this machine? */
  available(): Promise<boolean>;
  /** The session's timing, or null. */
  load(): Promise<unknown>;
  clear(): Promise<boolean>;
}

/** `window.mytutorosDesktop.marketplaceTransport`. */
export interface DesktopSendBridge {
  status(): Promise<unknown>;
  send(request: {
    path: string;
    method?: string;
    body?: unknown;
    auth: TransportAuth;
    /** Package bytes for a binary operation; main derives every header from them. */
    binaryBody?: Uint8Array;
    /** The page's claimed digest of `binaryBody`; main recomputes it and refuses a mismatch. */
    binarySha256?: string;
    idempotencyKey?: string;
    /** Ask main for the answer's bytes (`bytes` in the reply) instead of its parsed body. */
    expectBinary?: boolean;
  }): Promise<unknown>;
}

export interface DesktopBridges {
  tokens: DesktopTokenBridge;
  market: DesktopSendBridge;
}

/** The shell's bridges when the preload offers both, else null. */
export function desktopBridges(): DesktopBridges | null {
  if (typeof window === "undefined") return null;
  const shell = (window as unknown as {
    mytutorosDesktop?: { marketplaceTokens?: Partial<DesktopTokenBridge>; marketplaceTransport?: Partial<DesktopSendBridge> };
  }).mytutorosDesktop;
  const tokens = shell?.marketplaceTokens;
  const market = shell?.marketplaceTransport;
  if (
    tokens && typeof tokens.available === "function" && typeof tokens.load === "function" && typeof tokens.clear === "function" &&
    market && typeof market.status === "function" && typeof market.send === "function"
  ) {
    return { tokens: tokens as DesktopTokenBridge, market: market as DesktopSendBridge };
  }
  return null;
}

/** The session's timing as main answers it, or null for anything else. Only these fields are read. */
function parseStamp(raw: unknown): (SessionStamp & { sealed: boolean }) | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (
    typeof value.accessExpiresAt === "number" && Number.isFinite(value.accessExpiresAt) &&
    typeof value.refreshExpiresAt === "number" && Number.isFinite(value.refreshExpiresAt) &&
    typeof value.accountId === "string" && value.accountId
  ) {
    return {
      accessExpiresAt: value.accessExpiresAt,
      refreshExpiresAt: value.refreshExpiresAt,
      accountId: value.accountId,
      sealed: value.sealed === true,
    };
  }
  return null;
}

/**
 * The desktop's store (`custody: "desktop-managed"`). It asks main what the session's timing is and
 * tells main to forget it; nothing else. `kind` follows what main last said: `desktop-secure` when
 * the session is sealed in the vault, `memory` when it is held in main's memory only, and, with no
 * session, whether one could be sealed.
 */
export function createDesktopManagedTokenStore(bridge: DesktopTokenBridge): TokenStore {
  let sealed = false;
  return {
    custody: "desktop-managed",
    get kind(): TokenStorageKind {
      return sealed ? "desktop-secure" : "memory";
    },
    async load() {
      try {
        const stamp = parseStamp(await bridge.load());
        if (stamp) {
          sealed = stamp.sealed;
          return { accessExpiresAt: stamp.accessExpiresAt, refreshExpiresAt: stamp.refreshExpiresAt, accountId: stamp.accountId };
        }
        sealed = (await bridge.available()) === true;
        return null;
      } catch {
        return null;
      }
    },
    async clear() {
      try {
        await bridge.clear();
      } catch {
        /* nothing more can be done from here */
      }
    },
  };
}

function abortable<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) return Promise.reject(new MarketplaceNetworkError({ cause: signal.reason }));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new MarketplaceNetworkError({ cause: signal.reason }));
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      value => { signal.removeEventListener("abort", onAbort); resolve(value); },
      error => { signal.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

/** The package bytes of a binary answer, in whatever shape the bridge carried them, or null. */
function toBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Array.isArray(value) && value.every(item => typeof item === "number")) return Uint8Array.from(value);
  if (typeof value === "string" && value) {
    try {
      const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
      return Uint8Array.from(binary, char => char.charCodeAt(0));
    } catch {
      return null;
    }
  }
  return null;
}

/** Main's answer as a transport reply. Status 0, or an answer in no known shape, is "could not be reached". */
function toReply(raw: unknown): TransportReply {
  if (raw && typeof raw === "object") {
    const answer = raw as Record<string, unknown>;
    if (answer.ok === true && typeof answer.status === "number") {
      return { status: answer.status, json: answer.json ?? null, retryAfterSeconds: null, bytes: toBytes(answer.bytes) };
    }
    const error = answer.ok === false && answer.error && typeof answer.error === "object" ? (answer.error as Record<string, unknown>) : null;
    if (error && typeof error.status === "number" && error.status > 0 && typeof error.code === "string" && typeof error.message === "string") {
      const wait = typeof error.retry_after === "number" && Number.isFinite(error.retry_after) && error.retry_after >= 0 ? error.retry_after : null;
      return { status: error.status, json: { code: error.code, message: error.message }, retryAfterSeconds: wait };
    }
  }
  throw new MarketplaceNetworkError();
}

export function createDesktopTransport(bridges: DesktopBridges): MarketplaceTransport {
  return {
    kind: "desktop",
    store: createDesktopManagedTokenStore(bridges.tokens),
    async status() {
      try {
        const answer = (await bridges.market.status()) as { problem?: unknown } | null;
        const problem = answer?.problem;
        if (problem === null) return { problem: null };
        return { problem: (problem === "invalid" || problem === "insecure" ? problem : "unset") as MarketplaceProblem };
      } catch {
        return { problem: "unset" };
      }
    },
    async send(path, request: TransportRequest) {
      let raw: unknown;
      try {
        raw = await abortable(
          bridges.market.send({
            path,
            method: request.method,
            body: request.body,
            auth: request.auth,
            binaryBody: request.binaryBody,
            binarySha256: request.binarySha256,
            idempotencyKey: request.idempotencyKey,
            expectBinary: request.expectBinary,
          }),
          request.signal,
        );
      } catch (cause) {
        throw cause instanceof MarketplaceNetworkError ? cause : new MarketplaceNetworkError({ cause });
      }
      return toReply(raw);
    },
  };
}
