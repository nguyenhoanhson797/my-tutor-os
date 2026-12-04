import { afterEach, describe, expect, it, vi } from "vitest";

import { apiFetch, requestJson } from "@/shared/api/client";
import { invalidateSession, loadSession, platformFetch, platformFetchConditional, setSession } from "@/shared/api/platform";
import { createMarketplaceClient } from "@/shared/api/marketplace/client";
import { createMemoryTokenStore } from "@/shared/api/marketplace/token-store";
import { createFetchTransport } from "@/shared/api/marketplace/transport-fetch";
import { BASE, accountBody, deviceCodeBody, reply, sessionBody, tokenBody } from "./support";

interface Call {
  url: string;
  init: RequestInit;
  headers: Headers;
}

const LOCAL_CSRF = "local-csrf-VALUE";
const LOCAL_TENANT = "tenant-LOCAL";
const LOCAL_COOKIE = "LOCAL-COOKIE-VALUE";
const MARKETPLACE_SECRETS = ["access-1", "refresh-1", "dev-SECRET-code"];

/** One fetch for the whole page, so a leak in either direction would show up in the same list. */
function pageFetch() {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init, headers: new Headers(init.headers) });
    if (url.startsWith(BASE)) {
      const path = new URL(url).pathname.replace(/^\/api\/v1/, "");
      if (path === "/auth/device/code") return reply(200, deviceCodeBody);
      if (path === "/auth/device/token") return reply(200, tokenBody(1));
      if (path === "/auth/session") return reply(200, sessionBody);
      if (path === "/auth/me") return reply(200, accountBody);
      return reply(200, { items: [] });
    }
    return reply(200, {});
  });
  vi.stubGlobal("fetch", fetchImpl);
  return calls;
}

afterEach(() => {
  invalidateSession();
  vi.unstubAllGlobals();
  document.cookie = "mtos_session=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
});

function signInLocally() {
  setSession({ user: null, tenant: { id: LOCAL_TENANT, name: "Personal", kind: "personal" }, memberships: [], csrf_token: LOCAL_CSRF });
  document.cookie = `mtos_session=${LOCAL_COOKIE}; path=/`;
}

describe("the marketplace and the local product never share credentials", () => {
  it("sends no local cookie, CSRF token or tenant to the marketplace host, and a bearer only where the contract wants one", async () => {
    const calls = pageFetch();
    signInLocally();
    // No fetch injected: this is the client the page really builds, on the page's own fetch.
    const client = createMarketplaceClient({ transport: createFetchTransport({ baseUrl: BASE, store: createMemoryTokenStore() }), clientId: "mytutoros-web" });

    await client.requestDeviceCode("MyTutorOS web");
    await client.pollDeviceToken("dev-SECRET-code");
    await client.getSession();
    await client.getMe();
    await client.publicFetch("/catalog/featured");

    expect(calls.map(call => new URL(call.url).pathname.replace(/^\/api\/v1/, ""))).toEqual([
      "/auth/device/code",
      "/auth/device/token",
      "/auth/session",
      "/auth/me",
      "/catalog/featured",
    ]);
    for (const call of calls) {
      expect(call.url.startsWith(`${BASE}/api/v1/`)).toBe(true);
      expect(call.init.credentials).toBe("omit");
      for (const name of ["cookie", "x-csrf-token", "x-tenant-id", "if-match", "idempotency-key"]) {
        expect(call.headers.has(name), `${call.url} must not carry ${name}`).toBe(false);
      }
      const everything = JSON.stringify([call.url, call.init, [...call.headers.entries()]]);
      for (const local of [LOCAL_CSRF, LOCAL_TENANT, LOCAL_COOKIE]) expect(everything).not.toContain(local);
      const wantsBearer = /\/auth\/(session|me)$/.test(call.url);
      expect(call.headers.get("authorization")).toBe(wantsBearer ? "Bearer access-1" : null);
    }
  });

  it("attaches no marketplace token to any local request, and the local helpers keep their own behaviour", async () => {
    const calls = pageFetch();
    signInLocally();
    const client = createMarketplaceClient({ transport: createFetchTransport({ baseUrl: BASE, store: createMemoryTokenStore() }), clientId: "mytutoros-web" });
    await client.requestDeviceCode();
    await client.pollDeviceToken("dev-SECRET-code");
    await client.getMe();
    const marketplaceCalls = calls.length;

    await platformFetch("/courses/c1");
    await platformFetch("/courses/c1", { method: "PATCH", body: { title: "x" }, revision: 2, idempotencyKey: "k" });
    await platformFetchConditional("/ui/context", "etag");
    await loadSession(true);
    await apiFetch("/api/v1/auth/status");
    await requestJson("/api/v1/agent/status");

    const local = calls.slice(marketplaceCalls);
    expect(local).toHaveLength(6);
    for (const call of local) {
      expect(call.url.startsWith("/"), `${call.url} stays on this origin`).toBe(true);
      expect(call.url).not.toContain(BASE);
      expect(call.headers.has("authorization"), `${call.url} must not carry a bearer`).toBe(false);
      const everything = JSON.stringify([call.url, call.init, [...call.headers.entries()]]);
      for (const secret of MARKETPLACE_SECRETS) expect(everything).not.toContain(secret);
    }
    // And the local requests are still exactly what they were: the cookie session, CSRF and tenant.
    const patch = local[1];
    expect(patch.init.credentials).toBe("include");
    expect(patch.headers.get("x-csrf-token")).toBe(LOCAL_CSRF);
    expect(patch.headers.get("x-tenant-id")).toBe(LOCAL_TENANT);
  });

  it("refuses a path that would move a marketplace request off the marketplace origin", async () => {
    const calls = pageFetch();
    const client = createMarketplaceClient({ transport: createFetchTransport({ baseUrl: BASE, store: createMemoryTokenStore() }), clientId: "mytutoros-web" });
    for (const path of ["//evil.example/x", "https://evil.example/x", "/ok\\..\\x", "/a#b", "no-slash"]) {
      await expect(client.publicFetch(path)).rejects.toThrow();
      await expect(client.authorizedFetch(path)).rejects.toBeDefined();
    }
    expect(calls).toHaveLength(0);
  });
});
