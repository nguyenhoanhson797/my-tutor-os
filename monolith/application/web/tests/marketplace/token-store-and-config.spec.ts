import { afterEach, describe, expect, it, vi } from "vitest";

import { configuredMarketplaceBase, resolveMarketplaceBase } from "@/shared/api/marketplace/config";
import { createMemoryTokenStore } from "@/shared/api/marketplace/token-store";
import { createDesktopManagedTokenStore, type DesktopTokenBridge } from "@/shared/api/marketplace/transport-desktop";
import { BASE, accountBody, clientFor, fakeMarketplace, reply, tokenBody } from "./support";

const STAMP = { accessExpiresAt: 1_900_000, refreshExpiresAt: 9_000_000, accountId: "acc_0004" };

function fakeBridge(overrides: Partial<DesktopTokenBridge> = {}) {
  const bridge: DesktopTokenBridge = {
    available: vi.fn(async () => true),
    load: vi.fn(async (): Promise<unknown> => ({ ...STAMP, sealed: true })),
    clear: vi.fn(async () => true),
    ...overrides,
  };
  return bridge;
}

afterEach(() => {
  delete (window as { mytutorosDesktop?: unknown }).mytutorosDesktop;
  vi.resetModules();
});

describe("where the session lives", () => {
  it("keeps the tokens in memory in a plain browser, and touches no browser storage or cookie", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const store = createMemoryTokenStore();
    const { client } = clientFor(fakeMarketplace({ "POST /auth/device/token": () => reply(200, tokenBody(1)), "GET /auth/me": () => reply(200, accountBody) }).fetchImpl, { store });

    await client.pollDeviceToken("dev-1");
    await client.getMe();

    expect(store.kind).toBe("memory");
    expect(store.custody).toBe("page");
    expect(await store.load()).toMatchObject({ accessToken: "access-1" });
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).not.toContain("access-1");
    expect(document.cookie).not.toContain("refresh-1");
    // A second page has its own memory: nothing carries over.
    expect(await createMemoryTokenStore().load()).toBeNull();
  });

  it("on the desktop the page's store only asks main for the session's timing, and can forget it", async () => {
    const bridge = fakeBridge();
    const store = createDesktopManagedTokenStore(bridge);

    expect(store.custody).toBe("desktop-managed");
    expect(await store.load()).toEqual(STAMP);
    expect(store.kind).toBe("desktop-secure");
    expect("save" in store, "the page has nothing to write").toBe(false);

    await store.clear();
    expect(bridge.clear).toHaveBeenCalledTimes(1);
  });

  it("reads only the timing fields, so a bridge that said more would still not hand a token on", async () => {
    const leaky = fakeBridge({
      load: vi.fn(async () => ({ ...STAMP, sealed: true, accessToken: "access-LEAK", refreshToken: "refresh-LEAK", access_token: "access-LEAK" })),
    });
    const loaded = await createDesktopManagedTokenStore(leaky).load();
    expect(loaded).toEqual(STAMP);
    expect(JSON.stringify(loaded)).not.toContain("LEAK");
  });

  it("says memory when main holds the session unsealed, and follows main's answer with no session", async () => {
    const unsealed = createDesktopManagedTokenStore(fakeBridge({ load: vi.fn(async () => ({ ...STAMP, sealed: false })) }));
    await unsealed.load();
    expect(unsealed.kind).toBe("memory");

    const none = createDesktopManagedTokenStore(fakeBridge({ load: vi.fn(async () => null), available: vi.fn(async () => true) }));
    expect(await none.load()).toBeNull();
    expect(none.kind).toBe("desktop-secure");
    const cannotSeal = createDesktopManagedTokenStore(fakeBridge({ load: vi.fn(async () => null), available: vi.fn(async () => false) }));
    await cannotSeal.load();
    expect(cannotSeal.kind).toBe("memory");
  });

  it("treats a record in no known shape, or a bridge that fails, as no session, and never throws", async () => {
    for (const odd of [undefined, "a string", 42, {}, { accessExpiresAt: "soon", refreshExpiresAt: 1, accountId: "a" }, { ...STAMP, accountId: "" }]) {
      expect(await createDesktopManagedTokenStore(fakeBridge({ load: vi.fn(async () => odd) })).load()).toBeNull();
    }
    const broken = createDesktopManagedTokenStore(fakeBridge({
      load: vi.fn(async () => { throw new Error("ipc closed"); }),
      clear: vi.fn(async () => { throw new Error("ipc closed"); }),
    }));
    expect(await broken.load()).toBeNull();
    await expect(broken.clear()).resolves.toBeUndefined();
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
