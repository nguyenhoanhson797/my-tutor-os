import { afterEach, describe, expect, it, vi } from "vitest";

import { createMarketplaceAccount } from "@/shared/api/marketplace/account-state";
import { createMarketplaceClient } from "@/shared/api/marketplace/client";
import { resolveMarketplaceBase } from "@/shared/api/marketplace/config";
import { ContractShapeError } from "@/shared/api/marketplace/contract";
import { MarketplaceHttpError, MarketplaceNetworkError, MarketplaceSignedOutError } from "@/shared/api/marketplace/errors";
import { createMemoryTokenStore } from "@/shared/api/marketplace/token-store";
import { chooseMarketplaceTransport } from "@/shared/api/marketplace/transport";
import { createDesktopTransport, type DesktopBridges } from "@/shared/api/marketplace/transport-desktop";
import { createFetchTransport } from "@/shared/api/marketplace/transport-fetch";
import { BASE, accountBody, deviceCodeBody, noSleep, sessionBody } from "./support";

const ELECTRON_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) MyTutorOS/0.0.7 Chrome/150.0.0.0 Electron/45.4.1 Safari/537.36";
const NOW = Date.now();

afterEach(() => {
  delete (window as { mytutorosDesktop?: unknown }).mytutorosDesktop;
  Reflect.deleteProperty(navigator, "userAgent");
  vi.unstubAllGlobals();
});

function pretendToBeElectron() {
  Object.defineProperty(navigator, "userAgent", { value: ELECTRON_UA, configurable: true });
}

type Answer = { ok: true; status: number; json: unknown } | { ok: false; error: { status: number; code: string; message: string; retry_after: number | null } };

/**
 * A stand-in for the Electron main process behind the preload bridge. It holds the strings; the page
 * only ever sees what `crossed` records: every value that went over the bridge, either way.
 */
function fakeMain(options: { problem?: "unset" | "invalid" | "insecure" | null; sealed?: boolean } = {}) {
  let session: { n: number; issuedAt: number } | null = null;
  let accessGoodUntil = Infinity;
  const crossed: string[] = [];
  const requests: Record<string, unknown>[] = [];
  const marketplaceSaw: { path: string; authorization: string | null; body: unknown }[] = [];

  const summary = { token_type: "Bearer", expires_in: 900, refresh_expires_in: 2_592_000, account_id: "acc_0004" };
  const refusal = (status: number, code: string, message: string, retry_after: number | null = null): Answer => ({ ok: false, error: { status, code, message, retry_after } });

  const answer = (request: { path: string; method?: string; body?: unknown; auth: string }): Answer => {
    const authorization = request.auth === "session" && session ? `Bearer access-SECRET-${session.n}` : null;
    marketplaceSaw.push({ path: request.path, authorization, body: request.auth === "refresh" ? { refresh_token: session ? `refresh-SECRET-${session.n}` : null } : request.body });
    if (request.path === "/auth/device/code") return { ok: true, status: 200, json: deviceCodeBody };
    if (request.path === "/auth/device/token") {
      session = { n: 1, issuedAt: NOW };
      return { ok: true, status: 200, json: summary };
    }
    if (request.path === "/auth/refresh") {
      if (!session) return refusal(401, "no_session", "You are not signed in to the marketplace.");
      if (session.n >= 3) return refusal(401, "unauthorized", "The refresh token was revoked.");
      session = { n: session.n + 1, issuedAt: NOW };
      accessGoodUntil = Infinity;
      return { ok: true, status: 200, json: summary };
    }
    if (!session) return refusal(401, "no_session", "You are not signed in to the marketplace.");
    if (session.n < accessGoodUntil) {
      if (request.path === "/auth/me") return { ok: true, status: 200, json: accountBody };
      if (request.path === "/auth/session") return { ok: true, status: 200, json: sessionBody };
    }
    return refusal(401, "unauthorized", "The access token has expired.");
  };

  const record = (value: unknown) => { crossed.push(JSON.stringify(value) ?? "undefined"); return value; };
  const bridges: DesktopBridges = {
    tokens: {
      available: vi.fn(async () => record(options.sealed ?? true) as boolean),
      load: vi.fn(async () => record(session ? { accessExpiresAt: NOW + 900_000 + session.n, refreshExpiresAt: NOW + 2_592_000_000, accountId: "acc_0004", sealed: options.sealed ?? true } : null)),
      clear: vi.fn(async () => { session = null; return record(true) as boolean; }),
    },
    market: {
      status: vi.fn(async () => record({ problem: options.problem ?? null })),
      send: vi.fn(async (request: { path: string; method?: string; body?: unknown; auth: string }) => {
        record(request);
        requests.push(request as unknown as Record<string, unknown>);
        return record(answer(request as never));
      }),
    },
  };
  return {
    bridges,
    crossed,
    requests,
    marketplaceSaw,
    /** The access token the page holds has lapsed: the next request with it is refused. */
    expireAccess: () => { if (session) accessGoodUntil = session.n; },
    hasSession: () => session !== null,
  };
}

function desktopClient(main: ReturnType<typeof fakeMain>) {
  return createMarketplaceClient({ transport: createDesktopTransport(main.bridges), clientId: "mytutoros-desktop", now: () => NOW });
}

describe("the Electron transport path", () => {
  it("never touches fetch and never builds a bearer: the whole sign-in, a refresh and a sign-out go over the bridge", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const main = fakeMain();
    const client = desktopClient(main);

    expect(await client.availability()).toBeNull();
    expect(await client.hasTokens()).toBe(false);
    const code = await client.requestDeviceCode("MyTutorOS desktop");
    expect(code.user_code).toBe("BCDF-GHJK");
    expect(await client.pollDeviceToken(code.device_code)).toEqual({ status: "approved" });
    expect(await client.hasTokens()).toBe(true);
    expect(client.store.kind).toBe("desktop-secure");
    expect(client.store.custody).toBe("desktop-managed");
    expect(await client.getSession()).toMatchObject({ session_id: "ses_1" });
    expect(await client.getMe()).toMatchObject({ id: "acc_0004" });

    // The access token lapses in main's session: the client refreshes and retries once.
    main.expireAccess();
    expect(await client.getMe()).toMatchObject({ id: "acc_0004" });
    await client.signOut();
    expect(await client.hasTokens()).toBe(false);
    expect(main.hasSession()).toBe(false);

    expect(fetchSpy).not.toHaveBeenCalled();
    // What the page sent: a path, a method, a body and a decision. Nothing else, ever.
    for (const request of main.requests) {
      expect(Object.keys(request).filter(key => request[key] !== undefined).sort().every(key => ["auth", "body", "method", "path"].includes(key))).toBe(true);
      expect(["none", "session", "refresh"]).toContain(request.auth);
    }
    expect(main.requests.map(request => `${request.method} ${request.path} ${request.auth}`)).toEqual([
      "POST /auth/device/code none",
      "POST /auth/device/token none",
      "GET /auth/session session",
      "GET /auth/me session",
      "GET /auth/me session",
      "POST /auth/refresh refresh",
      "GET /auth/me session",
    ]);
    const refresh = main.requests.find(request => request.path === "/auth/refresh");
    expect(refresh?.body, "the page does not even name the refresh token").toBeUndefined();

    // And main, for its part, attached the bearer and the refresh token itself.
    expect(main.marketplaceSaw.find(saw => saw.path === "/auth/me")?.authorization).toBe("Bearer access-SECRET-1");
    expect(main.marketplaceSaw.find(saw => saw.path === "/auth/refresh")?.body).toEqual({ refresh_token: "refresh-SECRET-1" });
  });

  it("no token string crosses the bridge in either direction", async () => {
    const main = fakeMain();
    const client = desktopClient(main);
    const code = await client.requestDeviceCode();
    await client.pollDeviceToken(code.device_code);
    await client.getMe();
    main.expireAccess();
    await client.getMe();
    await client.signOut();

    expect(main.crossed.length).toBeGreaterThan(10);
    const everything = main.crossed.join("\n");
    expect(everything).not.toMatch(/(access|refresh)-SECRET/);
    expect(everything).not.toMatch(/bearer [a-z]|authorization|access_token|refresh_token|accessToken|refreshToken/i);
  });

  it("signs out cleanly when main reports the refresh refused, and asks main to forget the session", async () => {
    const main = fakeMain();
    const client = desktopClient(main);
    const ended = vi.fn();
    client.onSignedOut(ended);
    await client.pollDeviceToken("dev-1");

    // Rotate to the refresh token main will refuse.
    for (let round = 0; round < 2; round++) {
      main.expireAccess();
      await client.getMe();
    }
    main.expireAccess();
    await expect(client.getMe()).rejects.toMatchObject({ name: "MarketplaceSignedOutError", reason: "session-rejected" });
    expect(ended).toHaveBeenCalledWith("session-rejected");
    expect(main.bridges.tokens.clear).toHaveBeenCalled();
    expect(main.hasSession()).toBe(false);
    await expect(client.getMe()).rejects.toBeInstanceOf(MarketplaceSignedOutError);
  });

  it("turns main's typed errors into the errors the client already knows, and an unreachable main into a network error", async () => {
    const send = vi.fn();
    const bridges = fakeMain().bridges;
    const client = createMarketplaceClient({ transport: createDesktopTransport({ ...bridges, market: { ...bridges.market, send } }), clientId: "mytutoros-desktop" });

    send.mockResolvedValueOnce({ ok: false, error: { status: 429, code: "rate_limited", message: "Slow down.", retry_after: 7 } });
    await expect(client.requestDeviceCode()).rejects.toMatchObject({ name: "MarketplaceHttpError", status: 429, code: "rate_limited", message: "Slow down.", retryAfterSeconds: 7 });

    send.mockResolvedValueOnce({ ok: false, error: { status: 400, code: "authorization_pending", message: "Waiting.", retry_after: null } });
    expect(await client.pollDeviceToken("dev-1")).toEqual({ status: "pending" });

    send.mockResolvedValueOnce({ ok: false, error: { status: 0, code: "network", message: "The marketplace could not be reached.", retry_after: null } });
    await expect(client.requestDeviceCode()).rejects.toBeInstanceOf(MarketplaceNetworkError);
    send.mockRejectedValueOnce(new Error("ipc closed"));
    await expect(client.requestDeviceCode()).rejects.toBeInstanceOf(MarketplaceNetworkError);
    for (const odd of [undefined, null, "ok", { ok: true }, { ok: false }, { ok: false, error: { status: 500 } }]) {
      send.mockResolvedValueOnce(odd);
      await expect(client.requestDeviceCode()).rejects.toBeInstanceOf(MarketplaceNetworkError);
    }
    expect(MarketplaceHttpError).toBeDefined();
  });

  it("stops waiting on abort without sending the signal across, and refuses a token answer that still carries a secret", async () => {
    const main = fakeMain();
    const controller = new AbortController();
    const hang = vi.fn(() => new Promise(() => {}));
    const client = createMarketplaceClient({ transport: createDesktopTransport({ ...main.bridges, market: { ...main.bridges.market, send: hang } }), clientId: "mytutoros-desktop" });
    const pending = client.requestDeviceCode("MyTutorOS desktop", controller.signal);
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(MarketplaceNetworkError);
    expect(JSON.stringify(hang.mock.calls[0])).not.toContain("signal");

    const leaky = createMarketplaceClient({
      transport: createDesktopTransport({
        ...main.bridges,
        market: { ...main.bridges.market, send: vi.fn(async () => ({ ok: true, status: 200, json: { access_token: "access-LEAK", token_type: "Bearer", expires_in: 900, refresh_expires_in: 1000, account_id: "a" } })) },
      }),
      clientId: "mytutoros-desktop",
    });
    await expect(leaky.pollDeviceToken("dev-1")).rejects.toBeInstanceOf(ContractShapeError);
    expect(await leaky.hasTokens()).toBe(false);
  });

  it("does not keep a sign-in that lands after sign-out", async () => {
    const main = fakeMain();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const slow = vi.fn(async (request: Parameters<typeof main.bridges.market.send>[0]) => { await gate; return main.bridges.market.send(request); });
    const client = createMarketplaceClient({ transport: createDesktopTransport({ ...main.bridges, market: { ...main.bridges.market, send: slow } }), clientId: "mytutoros-desktop" });

    const poll = client.pollDeviceToken("dev-1").catch((error: unknown) => error);
    await client.signOut();
    release();
    expect(await poll).toBeInstanceOf(MarketplaceSignedOutError);
    expect(await client.hasTokens()).toBe(false);
  });
});

describe("choosing the transport", () => {
  it("is the desktop bridge when the preload offers one, whatever address the build was given", async () => {
    const main = fakeMain();
    (window as { mytutorosDesktop?: unknown }).mytutorosDesktop = { marketplaceTokens: main.bridges.tokens, marketplaceTransport: main.bridges.market };
    const choice = chooseMarketplaceTransport({ base: resolveMarketplaceBase(undefined) });
    expect(choice.chosen).toBe(true);
    if (choice.chosen) {
      expect(choice.transport.kind).toBe("desktop");
      expect(choice.transport.store.custody).toBe("desktop-managed");
    }
  });

  it("is the renderer's fetch in a plain browser, for development, with the page's own memory store", () => {
    const choice = chooseMarketplaceTransport({ base: resolveMarketplaceBase("http://127.0.0.1:8000") });
    expect(choice.chosen).toBe(true);
    if (choice.chosen) {
      expect(choice.transport.kind).toBe("fetch");
      expect(choice.transport.store.custody).toBe("page");
    }
    for (const problem of ["unset", "invalid", "insecure"] as const) {
      const raw = { unset: undefined, invalid: "nope", insecure: "http://market.example" }[problem];
      expect(chooseMarketplaceTransport({ base: resolveMarketplaceBase(raw) })).toEqual({ chosen: false, problem });
    }
  });

  it("refuses the renderer transport in the desktop shell, even when the bridge is missing: no bearer in page JavaScript", () => {
    pretendToBeElectron();
    expect(chooseMarketplaceTransport({ base: resolveMarketplaceBase("http://127.0.0.1:8000") })).toEqual({ chosen: false, problem: "unset" });
    expect(() => createFetchTransport({ baseUrl: BASE, store: createMemoryTokenStore() })).toThrow(/browser development only/);

    // A bridge without the user agent says the same thing.
    Reflect.deleteProperty(navigator, "userAgent");
    const main = fakeMain();
    (window as { mytutorosDesktop?: unknown }).mytutorosDesktop = { marketplaceTokens: main.bridges.tokens, marketplaceTransport: main.bridges.market };
    expect(() => createFetchTransport({ baseUrl: BASE, store: createMemoryTokenStore() })).toThrow(/browser development only/);
  });

  it("does not take a half-offered bridge for a whole one", () => {
    const main = fakeMain();
    (window as { mytutorosDesktop?: unknown }).mytutorosDesktop = { marketplaceTokens: main.bridges.tokens };
    expect(chooseMarketplaceTransport({ base: resolveMarketplaceBase("http://127.0.0.1:8000") })).toMatchObject({ chosen: true, transport: { kind: "fetch" } });
  });
});

describe("the account state machine over the desktop transport", () => {
  async function accountOn(main: ReturnType<typeof fakeMain>) {
    pretendToBeElectron();
    (window as { mytutorosDesktop?: unknown }).mytutorosDesktop = { marketplaceTokens: main.bridges.tokens, marketplaceTransport: main.bridges.market };
    // The build's own address is unset, as in a packaged build today: main owns the address.
    return createMarketplaceAccount({ base: resolveMarketplaceBase(undefined), poll: { sleep: noSleep } });
  }

  it("is switched off when main says the marketplace is, and then makes no marketplace request", async () => {
    for (const problem of ["unset", "invalid", "insecure"] as const) {
      const main = fakeMain({ problem });
      const controller = await accountOn(main);
      await controller.restore();
      expect(controller.getState()).toEqual({ phase: "unavailable", reason: problem });
      expect(main.requests).toHaveLength(0);
    }
  });

  it("signs in through main, ends signed in as the account, and its sign-in never reaches the page as a token", async () => {
    const main = fakeMain();
    const controller = await accountOn(main);
    await controller.restore();
    expect(controller.getState()).toEqual({ phase: "signed-out", notice: null });

    await controller.startSignIn();
    const state = controller.getState();
    expect(state).toMatchObject({ phase: "signed-in", storage: "desktop-secure", account: { id: "acc_0004" } });
    expect(main.crossed.join("\n")).not.toMatch(/(access|refresh)-SECRET/);

    await controller.signOut();
    expect(controller.getState()).toEqual({ phase: "signed-out", notice: null });
    expect(main.hasSession()).toBe(false);
  });

  it("restores a session main already holds without asking the person again", async () => {
    const main = fakeMain();
    const first = await accountOn(main);
    await first.restore();
    await first.startSignIn();

    const second = await accountOn(main);
    await second.restore();
    expect(second.getState()).toMatchObject({ phase: "signed-in", account: { id: "acc_0004" } });
  });
});
