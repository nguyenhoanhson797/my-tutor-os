import { vi } from "vitest";

import { createMarketplaceClient, type MarketplaceClient } from "@/shared/api/marketplace/client";
import { createMemoryTokenStore, type PageTokenStore } from "@/shared/api/marketplace/token-store";
import { createFetchTransport } from "@/shared/api/marketplace/transport-fetch";

export const BASE = "https://market.test";

export function reply(status: number, body?: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

export const deviceCodeBody = {
  device_code: "dev-SECRET-code",
  user_code: "BCDF-GHJK",
  verification_uri: `${BASE}/device`,
  verification_uri_complete: `${BASE}/device?user_code=BCDF-GHJK`,
  expires_in: 600,
  interval: 5,
};

/** A token pair; `n` makes each rotation distinguishable. */
export function tokenBody(n = 1) {
  return {
    access_token: `access-${n}`,
    refresh_token: `refresh-${n}`,
    token_type: "Bearer",
    expires_in: 900,
    refresh_expires_in: 2_592_000,
    account_id: "acc_0004",
  };
}

export const accountBody = {
  id: "acc_0004",
  email: "linh@example.test",
  display_name: "Linh Tran",
  roles: ["buyer"],
  email_verified: true,
  created_at: "2026-11-01T09:00:00Z",
  creator_id: null,
};

export const sessionBody = {
  session_id: "ses_1",
  account: accountBody,
  device_name: "MyTutorOS web",
  created_at: "2026-12-04T09:00:00Z",
  access_token_expires_at: "2026-12-04T09:15:00Z",
  refresh_token_expires_at: "2027-01-03T09:00:00Z",
};

export interface Seen {
  url: URL;
  method: string;
  headers: Headers;
  body: unknown;
  init: RequestInit;
}

export type Route = (seen: Seen) => Response | Promise<Response>;

/** A fetch that answers by "METHOD /path" (the path after /api/v1) and records every call. */
export function fakeMarketplace(routes: Record<string, Route>) {
  const seen: Seen[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const headers = new Headers(init.headers);
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    const entry: Seen = { url, method: String(init.method ?? "GET"), headers, body, init };
    seen.push(entry);
    const route = routes[`${entry.method} ${url.pathname.replace(/^\/api\/v1/, "")}`];
    if (!route) return reply(404, { code: "not_found", message: "no such route in the fake" });
    return route(entry);
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch & typeof fetchImpl, seen };
}

export function clientFor(
  fetchImpl: typeof fetch,
  options: { store?: PageTokenStore; now?: () => number } = {},
): { client: MarketplaceClient; store: PageTokenStore } {
  const store = options.store ?? createMemoryTokenStore();
  // The transport is injected: the client itself never builds a request.
  const transport = createFetchTransport({ baseUrl: BASE, store, fetchImpl, now: options.now });
  const client = createMarketplaceClient({ transport, clientId: "mytutoros-web", now: options.now });
  return { client, store };
}

/** Tokens as the store holds them, `ageSeconds` after they were issued at `issuedAt`. */
export function storedTokens(n = 1, issuedAt = Date.now()) {
  return {
    accessToken: `access-${n}`,
    refreshToken: `refresh-${n}`,
    accessExpiresAt: issuedAt + 900_000,
    refreshExpiresAt: issuedAt + 2_592_000_000,
    accountId: "acc_0004",
  };
}

/** A sleep that never finishes by itself and ends when the sign-in is cancelled. */
export function sleepUntilAborted(_ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

/** A sleep that returns at once, for flows that should run to the end. */
export const noSleep = () => Promise.resolve();
