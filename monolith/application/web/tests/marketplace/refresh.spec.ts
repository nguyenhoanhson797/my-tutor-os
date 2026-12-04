import { describe, expect, it, vi } from "vitest";

import { MarketplaceHttpError, MarketplaceNetworkError, MarketplaceSignedOutError } from "@/shared/api/marketplace/errors";
import { clientFor, fakeMarketplace, reply, accountBody, storedTokens, tokenBody } from "./support";

const NOW = 10_000_000_000;

function bearer(seen: { headers: Headers }) {
  return seen.headers.get("Authorization");
}

describe("refresh", () => {
  it("refreshes before the access token expires, then sends the request with the new one", async () => {
    const { fetchImpl, seen } = fakeMarketplace({
      "POST /auth/refresh": () => reply(200, tokenBody(2)),
      "GET /auth/me": () => reply(200, accountBody),
    });
    const { client, store } = clientFor(fetchImpl, { now: () => NOW });
    // 10 s of life left is inside the refresh margin.
    await store.save({ ...storedTokens(1, NOW), accessExpiresAt: NOW + 10_000 });

    expect(await client.getMe()).toMatchObject({ id: "acc_0004" });

    expect(seen.map(call => `${call.method} ${call.url.pathname}`)).toEqual(["POST /api/v1/auth/refresh", "GET /api/v1/auth/me"]);
    expect(seen[0].body).toEqual({ refresh_token: "refresh-1" });
    expect(bearer(seen[0])).toBeNull();
    expect(bearer(seen[1])).toBe("Bearer access-2");
    expect(await store.load()).toMatchObject({ accessToken: "access-2", refreshToken: "refresh-2" });
  });

  it("does not refresh while the access token is comfortably valid", async () => {
    const { fetchImpl, seen } = fakeMarketplace({ "GET /auth/me": () => reply(200, accountBody) });
    const { client, store } = clientFor(fetchImpl, { now: () => NOW });
    await store.save(storedTokens(1, NOW));
    await client.getMe();
    expect(seen).toHaveLength(1);
    expect(bearer(seen[0])).toBe("Bearer access-1");
  });

  it("on a 401 refreshes once and retries the original request once", async () => {
    let attempts = 0;
    const { fetchImpl, seen } = fakeMarketplace({
      "GET /auth/me": call => (bearer(call) === "Bearer access-2" ? reply(200, accountBody) : (attempts++, reply(401, { code: "unauthorized", message: "expired" }))),
      "POST /auth/refresh": () => reply(200, tokenBody(2)),
    });
    const { client, store } = clientFor(fetchImpl, { now: () => NOW });
    await store.save(storedTokens(1, NOW));

    expect(await client.getMe()).toMatchObject({ id: "acc_0004" });

    expect(seen.map(call => `${call.method} ${call.url.pathname} ${bearer(call) ?? "-"}`)).toEqual([
      "GET /api/v1/auth/me Bearer access-1",
      "POST /api/v1/auth/refresh -",
      "GET /api/v1/auth/me Bearer access-2",
    ]);
    expect(attempts).toBe(1);
    expect(await store.load()).toMatchObject({ accessToken: "access-2" });
  });

  it("signs out cleanly when the refresh is refused: tokens forgotten, no retry, no loop", async () => {
    const { fetchImpl, seen } = fakeMarketplace({
      "GET /auth/me": () => reply(401, { code: "unauthorized", message: "expired" }),
      "POST /auth/refresh": () => reply(401, { code: "unauthorized", message: "revoked" }),
    });
    const { client, store } = clientFor(fetchImpl, { now: () => NOW });
    await store.save(storedTokens(1, NOW));
    const ended = vi.fn();
    client.onSignedOut(ended);

    await expect(client.getMe()).rejects.toMatchObject({ name: "MarketplaceSignedOutError", reason: "session-rejected" });

    expect(seen.map(call => `${call.method} ${call.url.pathname}`)).toEqual(["GET /api/v1/auth/me", "POST /api/v1/auth/refresh"]);
    expect(await store.load()).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledWith("session-rejected");

    // Signed out means signed out: the next call goes nowhere near the network.
    await expect(client.getMe()).rejects.toBeInstanceOf(MarketplaceSignedOutError);
    expect(seen).toHaveLength(2);
  });

  it("stops after one retry: a fresh token that is refused too ends the session", async () => {
    const { fetchImpl, seen } = fakeMarketplace({
      "GET /auth/me": () => reply(401, { code: "unauthorized", message: "no" }),
      "POST /auth/refresh": () => reply(200, tokenBody(2)),
    });
    const { client, store } = clientFor(fetchImpl, { now: () => NOW });
    await store.save(storedTokens(1, NOW));

    await expect(client.getMe()).rejects.toBeInstanceOf(MarketplaceSignedOutError);

    expect(seen.map(call => `${call.method} ${call.url.pathname}`)).toEqual(["GET /api/v1/auth/me", "POST /api/v1/auth/refresh", "GET /api/v1/auth/me"]);
    expect(await store.load()).toBeNull();
  });

  it("shares one refresh between requests that fail together: refresh tokens rotate", async () => {
    const { fetchImpl, seen } = fakeMarketplace({
      "GET /auth/me": call => (bearer(call) === "Bearer access-1" ? reply(401, { code: "unauthorized", message: "expired" }) : reply(200, accountBody)),
      "GET /auth/session": call => (bearer(call) === "Bearer access-1" ? reply(401, { code: "unauthorized", message: "expired" }) : reply(200, {})),
      "POST /auth/refresh": async () => {
        await Promise.resolve();
        return reply(200, tokenBody(2));
      },
    });
    const { client, store } = clientFor(fetchImpl, { now: () => NOW });
    await store.save(storedTokens(1, NOW));

    await Promise.allSettled([client.getMe(), client.getSession()]);

    expect(seen.filter(call => call.url.pathname.endsWith("/auth/refresh"))).toHaveLength(1);
  });

  it("keeps the tokens when the refresh fails for a reason that says nothing about them", async () => {
    for (const failure of [() => reply(503, { code: "rate_limited", message: "later" }), () => reply(429, { code: "rate_limited", message: "slow" })]) {
      const { fetchImpl } = fakeMarketplace({
        "GET /auth/me": () => reply(401, { code: "unauthorized", message: "expired" }),
        "POST /auth/refresh": failure,
      });
      const { client, store } = clientFor(fetchImpl, { now: () => NOW });
      await store.save(storedTokens(1, NOW));
      await expect(client.getMe()).rejects.toBeInstanceOf(MarketplaceHttpError);
      expect(await store.load()).toMatchObject({ accessToken: "access-1" });
    }

    const offline = vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) as unknown as typeof fetch;
    const { client, store } = clientFor(offline, { now: () => NOW });
    await store.save({ ...storedTokens(1, NOW), accessExpiresAt: NOW + 1_000 });
    await expect(client.getMe()).rejects.toBeInstanceOf(MarketplaceNetworkError);
    expect(await store.load()).toMatchObject({ accessToken: "access-1" });
  });

  it("forgets a session whose refresh token has itself expired, without asking the service", async () => {
    const { fetchImpl, seen } = fakeMarketplace({});
    const { client, store } = clientFor(fetchImpl, { now: () => NOW });
    await store.save({ ...storedTokens(1, NOW), refreshExpiresAt: NOW - 1 });
    await expect(client.getMe()).rejects.toMatchObject({ reason: "session-expired" });
    expect(seen).toHaveLength(0);
    expect(await store.load()).toBeNull();
  });

  it("does not bring a session back when the person signs out during a refresh", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const { fetchImpl } = fakeMarketplace({
      "GET /auth/me": () => reply(401, { code: "unauthorized", message: "expired" }),
      "POST /auth/refresh": async () => {
        await gate;
        return reply(200, tokenBody(2));
      },
    });
    const { client, store } = clientFor(fetchImpl, { now: () => NOW });
    await store.save(storedTokens(1, NOW));

    const pending = client.getMe().catch((error: unknown) => error);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    await client.signOut();
    release();

    expect(await pending).toBeInstanceOf(MarketplaceSignedOutError);
    expect(await store.load()).toBeNull();
  });
});
