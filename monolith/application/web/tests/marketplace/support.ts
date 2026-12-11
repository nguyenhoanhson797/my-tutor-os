import { vi } from "vitest";

import { createMarketplaceClient, type MarketplaceClient } from "@/shared/api/marketplace/client";
import { createMemoryTokenStore, type PageTokenStore } from "@/shared/api/marketplace/token-store";
import { createFetchTransport } from "@/shared/api/marketplace/transport-fetch";
import { sha256Hex } from "@/shared/api/marketplace/transport-types";
import { canonicalJson } from "@/shared/api/marketplace/verify";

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
  /** The request body exactly as `fetch` received it (bytes for a package upload). */
  rawBody: unknown;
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
    const entry: Seen = { url, method: String(init.method ?? "GET"), headers, body, rawBody: init.body, init };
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

// --------------------------------------------------------------------- publish/install fixtures

export const PACKAGE_BYTES = new TextEncoder().encode("PK-fake-coursepkg-bytes");

export const manifestBody = {
  format: "coursepkg",
  version: 1,
  course_path: "course.json",
  license: { identifier: "CC-BY-4.0", allow_export: true, allow_edit: true, allow_remix: true, attribution: "Mina" },
  provenance: { creator: "acc_0001", release_id: "rel-1", course_id: "course-1" },
  assets: [],
  files: { "course.json": { sha256: "a".repeat(64), size_bytes: 123 } },
};

export const ownerListingBody = {
  id: "lst-1",
  course_id: "course-1",
  release_id: "rel-1",
  release_version: "1.0.0",
  status: "pending",
  moderation: { state: "pending", reason: null, decided_at: null },
  allow_export: true,
  title: "Zig Basics",
  summary: "Systems programming with Zig, from build scripts to allocators.",
  description: "",
  category: "programming",
  language: "en",
  level: "beginner",
  topics: ["zig"],
  duration_minutes: 150,
  outline: [],
  created_at: "2026-12-01T09:00:00Z",
  updated_at: "2026-12-01T09:00:00Z",
  published_at: null,
  withdrawn_at: null,
};

export const listingBody = {
  id: "lst-1",
  title: "Zig Basics",
  summary: "Systems programming with Zig, from build scripts to allocators.",
  category: "programming",
  language: "en",
  level: "beginner",
  topics: ["zig"],
  duration_minutes: 150,
  duration_bucket: "medium",
  rating: { average: null, count: 0 },
  creator: { id: "crt_0001", display_name: "Mina" },
  published_at: "2026-12-02T09:00:00Z",
};

/** A catalog detail as the service answers for a listing submitted without a description. */
export const listingDetailBody = {
  ...listingBody,
  description: "",
  outline: [],
  current_release: { id: "rel-1", version: "1.0.0", released_at: "2026-12-02T09:00:00Z" },
};

export const entitlementBody = {
  id: "ent-1",
  account_id: "acc_0004",
  listing_id: "lst-1",
  release_id: "rel-1",
  status: "active",
  source: "grant",
  granted_at: "2026-12-02T10:00:00Z",
  expires_at: null,
  listing: listingBody,
};

export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export interface SigningPair {
  privateKey: CryptoKey;
  publicKey: string;
}

/** A throwaway Ed25519 pair for the install-verification tests, as the service would sign. */
export async function signingPair(): Promise<SigningPair> {
  const pair = (await globalThis.crypto.subtle.generateKey({ name: "Ed25519" } as Algorithm, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey("raw", pair.publicKey));
  return { privateKey: pair.privateKey, publicKey: base64Url(raw) };
}

async function signForTest(pair: SigningPair, unsigned: Record<string, unknown>) {
  const signature = await globalThis.crypto.subtle.sign(
    { name: "Ed25519" } as Algorithm,
    pair.privateKey,
    new TextEncoder().encode(canonicalJson(unsigned)),
  );
  return { algorithm: "ed25519" as const, key_id: "test-key-1", value: base64Url(new Uint8Array(signature)) };
}

/** The statements body `getEntitlementPackageStatements` answers for `bytes`, signed by `pair`. */
export async function statementsBody(pair: SigningPair, bytes: Uint8Array) {
  const pkg = { package_id: "pkg_0123456789abcdef", release_id: "rel-1", sha256: await sha256Hex(bytes), size_bytes: bytes.length };
  const entitlement = {
    entitlement_id: "ent-1",
    account_id: "acc_0004",
    listing_id: "lst-1",
    release_id: "rel-1",
    issued_at: "2026-12-02T10:00:00Z",
    expires_at: null,
  };
  return {
    package: { ...pkg, signature: await signForTest(pair, pkg) },
    manifest: manifestBody,
    entitlement: { ...entitlement, signature: await signForTest(pair, entitlement) },
  };
}
