/**
 * Where the marketplace session lives, as far as this page is concerned.
 *
 * The tokens are bearer credentials, so the page is not trusted with them where it can be avoided:
 *
 * - On the desktop the main process holds them (sealed with Windows DPAPI in the desktop home, see
 *   desktop/src/marketplace-tokens.js) and adds the bearer to the request itself. The page's store
 *   is `desktop-managed`: it can ask whether there is a session and when it lapses
 *   (`SessionStamp`), and it can forget it. It cannot read or write a token; that implementation
 *   is `createDesktopManagedTokenStore` in transport-desktop.ts.
 * - In a plain browser, for development against the stub only, `PageTokenStore` keeps the pair in
 *   memory for the life of the page, and the browser-dev transport (transport-fetch.ts) is the one
 *   thing that reads it. There is no localStorage, sessionStorage, IndexedDB, cookie or URL
 *   fallback, ever.
 *
 * `TokenStore` is the small interface the client depends on. It only ever answers the timing of a
 * session, so the client has no way to touch a token string.
 */

/** What the page may know about a session: whose it is and when it lapses. Never a credential. */
export interface SessionStamp {
  /** Epoch milliseconds. */
  accessExpiresAt: number;
  refreshExpiresAt: number;
  accountId: string;
}

/** The pair itself. Only the browser-dev store and transport ever hold one. */
export interface MarketplaceTokens extends SessionStamp {
  accessToken: string;
  refreshToken: string;
}

/** `desktop-secure`: sealed by the desktop shell. `memory`: gone when the page (or the app) is. */
export type TokenStorageKind = "desktop-secure" | "memory";

/** Who holds the token strings: this page, or the desktop's main process. */
export type TokenCustody = "page" | "desktop-managed";

export interface TokenStore {
  readonly kind: TokenStorageKind;
  readonly custody: TokenCustody;
  /** The session's timing, or null when there is no session. */
  load(): Promise<SessionStamp | null>;
  /** Forget the session. */
  clear(): Promise<void>;
}

/** The browser-dev store: it holds the strings, in memory, for the browser transport only. */
export interface PageTokenStore extends TokenStore {
  readonly custody: "page";
  load(): Promise<MarketplaceTokens | null>;
  save(tokens: MarketplaceTokens): Promise<void>;
  /** Bumped by every clear(), so a request already in flight can tell the session ended. */
  readonly generation: number;
}

export function createMemoryTokenStore(): PageTokenStore {
  let held: MarketplaceTokens | null = null;
  let generation = 0;
  return {
    kind: "memory",
    custody: "page",
    get generation() {
      return generation;
    },
    async load() {
      return held ? { ...held } : null;
    },
    async save(tokens) {
      held = { ...tokens };
    },
    async clear() {
      generation++;
      held = null;
    },
  };
}
