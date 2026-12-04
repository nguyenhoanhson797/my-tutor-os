/**
 * Where the marketplace tokens live.
 *
 * These are bearer credentials, so the rules are narrow:
 *
 * - On the desktop they are sealed by the desktop shell (Windows DPAPI through Electron's
 *   safeStorage, in the desktop home beside its other secrets) and reach this page only through
 *   the preload bridge `window.mytutorosDesktop.marketplaceTokens`.
 * - In a plain browser, or on a desktop that cannot encrypt, they are kept in memory for the life
 *   of the page and `kind` says "memory", so the UI can tell the person. There is no
 *   localStorage, sessionStorage, IndexedDB, cookie or URL fallback, ever.
 *
 * `TokenStore` is the one small interface the client depends on; later marketplace slices reuse
 * the same store through `defaultTokenStore()`.
 */

export interface MarketplaceTokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds. */
  accessExpiresAt: number;
  refreshExpiresAt: number;
  accountId: string;
}

/** `desktop-secure`: sealed by the desktop shell. `memory`: gone when the page is. */
export type TokenStorageKind = "desktop-secure" | "memory";

export interface TokenStore {
  readonly kind: TokenStorageKind;
  load(): Promise<MarketplaceTokens | null>;
  save(tokens: MarketplaceTokens): Promise<void>;
  clear(): Promise<void>;
}

/** The preload bridge. Every call crosses IPC, so every call is async. */
export interface DesktopTokenBridge {
  available(): Promise<boolean>;
  load(): Promise<string | null>;
  save(value: string): Promise<boolean>;
  clear(): Promise<boolean>;
}

export function createMemoryTokenStore(): TokenStore {
  let held: MarketplaceTokens | null = null;
  return {
    kind: "memory",
    async load() {
      return held ? { ...held } : null;
    },
    async save(tokens) {
      held = { ...tokens };
    },
    async clear() {
      held = null;
    },
  };
}

function parseTokens(raw: string): MarketplaceTokens | null {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (
      typeof value.accessToken === "string" && value.accessToken &&
      typeof value.refreshToken === "string" && value.refreshToken &&
      typeof value.accountId === "string" &&
      typeof value.accessExpiresAt === "number" && Number.isFinite(value.accessExpiresAt) &&
      typeof value.refreshExpiresAt === "number" && Number.isFinite(value.refreshExpiresAt)
    ) {
      return {
        accessToken: value.accessToken,
        refreshToken: value.refreshToken,
        accessExpiresAt: value.accessExpiresAt,
        refreshExpiresAt: value.refreshExpiresAt,
        accountId: value.accountId,
      };
    }
  } catch {
    /* an unreadable record is the same as none */
  }
  return null;
}

/**
 * The desktop store. It asks the shell once whether it can seal secrets; when it cannot, or a
 * write is refused, the tokens are held in memory for this page instead (never written in the
 * clear) and `kind` reports "memory".
 */
export function createDesktopTokenStore(bridge: DesktopTokenBridge): TokenStore {
  const fallback = createMemoryTokenStore();
  let secure: boolean | null = null;
  let spilled = false;

  async function canSeal(): Promise<boolean> {
    if (secure === null) {
      try {
        secure = (await bridge.available()) === true;
      } catch {
        secure = false;
      }
    }
    return secure;
  }

  return {
    get kind() {
      return secure === true && !spilled ? "desktop-secure" : "memory";
    },
    async load() {
      const held = await fallback.load();
      if (held) return held;
      if (!(await canSeal())) return null;
      try {
        const raw = await bridge.load();
        if (raw === null) return null;
        const tokens = parseTokens(raw);
        if (!tokens) await bridge.clear();
        return tokens;
      } catch {
        return null;
      }
    },
    async save(tokens) {
      if (await canSeal()) {
        try {
          if ((await bridge.save(JSON.stringify(tokens))) === true) {
            spilled = false;
            await fallback.clear();
            return;
          }
        } catch {
          /* fall through to memory */
        }
        spilled = true;
      }
      await fallback.save(tokens);
    },
    async clear() {
      await fallback.clear();
      spilled = false;
      if (secure === false) return;
      try {
        await bridge.clear();
      } catch {
        /* nothing more can be done from here */
      }
    },
  };
}

function desktopBridge(): DesktopTokenBridge | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as unknown as { mytutorosDesktop?: { marketplaceTokens?: Partial<DesktopTokenBridge> } })
    .mytutorosDesktop?.marketplaceTokens;
  if (
    candidate &&
    typeof candidate.available === "function" &&
    typeof candidate.load === "function" &&
    typeof candidate.save === "function" &&
    typeof candidate.clear === "function"
  ) {
    return candidate as DesktopTokenBridge;
  }
  return null;
}

let shared: TokenStore | null = null;

/** The store this page uses: the desktop's sealed store when the shell offers one, else memory. */
export function defaultTokenStore(): TokenStore {
  if (!shared) {
    const bridge = desktopBridge();
    shared = bridge ? createDesktopTokenStore(bridge) : createMemoryTokenStore();
  }
  return shared;
}
