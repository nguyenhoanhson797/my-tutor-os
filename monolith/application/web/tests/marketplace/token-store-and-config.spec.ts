import { afterEach, describe, expect, it, vi } from "vitest";

import { configuredMarketplaceBase, resolveMarketplaceBase } from "@/shared/api/marketplace/config";
import {
  createDesktopTokenStore,
  createMemoryTokenStore,
  type DesktopTokenBridge,
  type MarketplaceTokens,
} from "@/shared/api/marketplace/token-store";
import { BASE, accountBody, clientFor, fakeMarketplace, reply, storedTokens, tokenBody } from "./support";

const TOKENS: MarketplaceTokens = storedTokens(1, 1_000_000);

function fakeBridge(overrides: Partial<DesktopTokenBridge> = {}) {
  let sealed: string | null = null;
  const bridge: DesktopTokenBridge = {
    available: vi.fn(async () => true),
    load: vi.fn(async () => sealed),
    save: vi.fn(async (value: string) => { sealed = value; return true; }),
    clear: vi.fn(async () => { sealed = null; return true; }),
    ...overrides,
  };
  return { bridge, sealed: () => sealed };
}

afterEach(() => {
  delete (window as { mytutorosDesktop?: unknown }).mytutorosDesktop;
  vi.resetModules();
});

describe("where the tokens live", () => {
  it("keeps them in memory in a plain browser, and touches no browser storage or cookie", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const store = createMemoryTokenStore();
    const { client } = clientFor(fakeMarketplace({ "POST /auth/device/token": () => reply(200, tokenBody(1)), "GET /auth/me": () => reply(200, accountBody) }).fetchImpl, { store });

    await client.pollDeviceToken("dev-1");
    await client.getMe();

    expect(store.kind).toBe("memory");
    expect(await store.load()).toMatchObject({ accessToken: "access-1" });
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).not.toContain("access-1");
    expect(document.cookie).not.toContain("refresh-1");
    // A second page has its own memory: nothing carries over.
    expect(await createMemoryTokenStore().load()).toBeNull();
  });

  it("hands the desktop shell one sealed record and reads it back", async () => {
    const { bridge, sealed } = fakeBridge();
    const store = createDesktopTokenStore(bridge);

    await store.save(TOKENS);
    expect(store.kind).toBe("desktop-secure");
    expect(JSON.parse(sealed() ?? "null")).toEqual(TOKENS);

    // A new page (a restart) reads what the shell kept.
    expect(await createDesktopTokenStore(bridge).load()).toEqual(TOKENS);

    await store.clear();
    expect(bridge.clear).toHaveBeenCalled();
    expect(await createDesktopTokenStore(bridge).load()).toBeNull();
  });

  it("falls back to memory, and says so, when the shell cannot seal secrets", async () => {
    const { bridge } = fakeBridge({ available: vi.fn(async () => false) });
    const store = createDesktopTokenStore(bridge);
    await store.save(TOKENS);
    expect(store.kind).toBe("memory");
    expect(bridge.save).not.toHaveBeenCalled();
    expect(await store.load()).toEqual(TOKENS);
    expect(localStorage.length).toBe(0);
  });

  it("falls back to memory when a write is refused, and never to browser storage", async () => {
    const { bridge } = fakeBridge({ save: vi.fn(async () => false) });
    const store = createDesktopTokenStore(bridge);
    await store.save(TOKENS);
    expect(store.kind).toBe("memory");
    expect(await store.load()).toEqual(TOKENS);
    expect(localStorage.length).toBe(0);
    await store.clear();
    expect(await store.load()).toBeNull();
  });

  it("drops a stored record it cannot read instead of using it", async () => {
    const { bridge } = fakeBridge({ load: vi.fn(async () => '{"accessToken":"x"}'), clear: vi.fn(async () => true) });
    const store = createDesktopTokenStore(bridge);
    expect(await store.load()).toBeNull();
    expect(bridge.clear).toHaveBeenCalled();
  });

  it("is chosen by what the page is running in: the shell's bridge when present, memory otherwise", async () => {
    const plain = await import("@/shared/api/marketplace/token-store");
    expect(plain.defaultTokenStore().kind).toBe("memory");

    vi.resetModules();
    const { bridge } = fakeBridge();
    (window as { mytutorosDesktop?: unknown }).mytutorosDesktop = { marketplaceTokens: bridge };
    const desktop = await import("@/shared/api/marketplace/token-store");
    const store = desktop.defaultTokenStore();
    await store.save(TOKENS);
    expect(bridge.save).toHaveBeenCalledTimes(1);
    expect(store.kind).toBe("desktop-secure");
  });
});

describe("the marketplace address", () => {
  it("is empty by default, so nothing changes when it is not set", () => {
    expect(configuredMarketplaceBase()).toEqual({ url: "", problem: "unset" });
    for (const unset of [undefined, null, "", "   "]) {
      expect(resolveMarketplaceBase(unset)).toEqual({ url: "", problem: "unset" });
    }
  });

  it("accepts https anywhere and http only for this machine, as an origin", () => {
    expect(resolveMarketplaceBase(BASE)).toEqual({ url: BASE, problem: null });
    expect(resolveMarketplaceBase("https://marketplace.mytutoros.com/api/v1/")).toEqual({ url: "https://marketplace.mytutoros.com", problem: null });
    expect(resolveMarketplaceBase("http://127.0.0.1:8000")).toEqual({ url: "http://127.0.0.1:8000", problem: null });
    expect(resolveMarketplaceBase("http://localhost:8000")).toEqual({ url: "http://localhost:8000", problem: null });
  });

  it("refuses cleartext to another host, other schemes and credentials in the address", () => {
    expect(resolveMarketplaceBase("http://market.example")).toEqual({ url: "", problem: "insecure" });
    for (const bad of ["ftp://market.example", "javascript:alert(1)", "market.example", "https://user:pw@market.example", "not a url"]) {
      expect(resolveMarketplaceBase(bad), bad).toEqual({ url: "", problem: "invalid" });
    }
  });
});
