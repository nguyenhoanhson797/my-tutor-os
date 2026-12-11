import { webcrypto } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { invalidateSession, PlatformApiError, setSession } from "@/shared/api/platform";
import { createMemoryTokenStore } from "@/shared/api/marketplace/token-store";
import { sha256Hex } from "@/shared/api/marketplace/transport-types";
import { MarketplaceInstallError } from "@/shared/api/marketplace/verify";
import { resolveMarketplaceBase, resolveMarketplaceSigningKey } from "@/shared/api/marketplace/config";
import { chooseMarketplaceTransport } from "@/shared/api/marketplace/transport";
import { installEntitlement, publishCourse, type LocalPackageOps } from "@/features/settings/sections/marketplace/publish-install";
import { localPackageOps } from "@/features/settings/sections/marketplace-local/localPackage";
import {
  BASE,
  clientFor,
  entitlementBody,
  fakeMarketplace,
  listingBody,
  listingDetailBody,
  manifestBody,
  ownerListingBody,
  PACKAGE_BYTES,
  reply,
  signingPair,
  statementsBody,
  storedTokens,
  type Route,
  type SigningPair,
} from "./support";

// The jsdom realm may lack WebCrypto's subtle digest/sign; the code under test uses the realm's
// crypto exactly as a browser would, so borrow Node's when the realm has none.
if (!globalThis.crypto?.subtle) vi.stubGlobal("crypto", webcrypto);

function storedBody() {
  return {
    package_id: "pkg_0123456789abcdef",
    release_id: "rel-1",
    sha256: "b".repeat(64),
    size_bytes: PACKAGE_BYTES.length,
    manifest: manifestBody,
  };
}

async function signedInClient(routes: Record<string, Route>) {
  const fake = fakeMarketplace(routes);
  const store = createMemoryTokenStore();
  await store.save(storedTokens(1));
  const { client } = clientFor(fake.fetchImpl, { store });
  return { ...fake, client };
}

function fakeLocal(overrides: Partial<LocalPackageOps> = {}): LocalPackageOps {
  return {
    listCourses: vi.fn(async () => [{ id: "course-1", title: "Zig Basics", description: "Systems programming with Zig." }]),
    listReleases: vi.fn(async () => [{ id: "rel-1", label: "Release 1" }]),
    exportRelease: vi.fn(async () => PACKAGE_BYTES),
    importPackage: vi.fn(async () => ({ courseId: "course-imported" })),
    ...overrides,
  };
}

const submission = {
  release_id: "rel-1",
  title: "Zig Basics",
  summary: "Systems programming with Zig, from build scripts to allocators.",
  category: "programming" as const,
  language: "en",
  level: "beginner" as const,
  duration_minutes: 150,
  allow_export: true,
};

afterEach(() => {
  invalidateSession();
  vi.unstubAllGlobals();
  if (!globalThis.crypto?.subtle) vi.stubGlobal("crypto", webcrypto);
});

describe("publish: export locally, submit the listing, upload the bytes", () => {
  it("exports first, submits under the local release id, then PUTs the unchanged bytes with its digest", async () => {
    const local = fakeLocal();
    const { client, seen } = await signedInClient({
      "POST /courses/course-1/listings": () => reply(201, ownerListingBody),
      "PUT /releases/rel-1/package": () => reply(201, storedBody()),
    });

    const { listing, stored } = await publishCourse(client, local, { courseId: "course-1", submission });

    expect(listing).toMatchObject({ id: "lst-1", status: "pending", release_id: "rel-1" });
    expect(stored).toMatchObject({ package_id: "pkg_0123456789abcdef", release_id: "rel-1" });
    expect(local.exportRelease).toHaveBeenCalledWith("rel-1");
    expect(seen.map(call => `${call.method} ${call.url.pathname}`)).toEqual([
      "POST /api/v1/courses/course-1/listings",
      "PUT /api/v1/releases/rel-1/package",
    ]);
    const upload = seen[1];
    expect(upload.headers.get("authorization")).toBe("Bearer access-1");
    expect(upload.headers.get("content-type")).toBe("application/octet-stream");
    expect(upload.headers.get("x-content-sha256")).toBe(await sha256Hex(PACKAGE_BYTES));
    expect(upload.init.credentials).toBe("omit");
    expect(upload.rawBody).toBe(PACKAGE_BYTES);
    for (const header of ["cookie", "x-csrf-token", "x-tenant-id"]) {
      expect(upload.headers.has(header), header).toBe(false);
    }
    const submit = seen[0];
    expect(submit.body).toMatchObject({ release_id: "rel-1", title: "Zig Basics", allow_export: true });
  });

  it("creates no listing when the local export fails", async () => {
    const local = fakeLocal({
      exportRelease: vi.fn(async () => {
        throw new Error("Export failed (license_no_export).");
      }),
    });
    const { client, seen } = await signedInClient({});
    await expect(publishCourse(client, local, { courseId: "course-1", submission })).rejects.toThrow("Export failed");
    // A failed export never reaches the marketplace.
    expect(seen).toHaveLength(0);
  });

  it("refuses signed-out publish without any network call", async () => {
    const fake = fakeMarketplace({});
    const { client } = clientFor(fake.fetchImpl, { store: createMemoryTokenStore() });
    await expect(publishCourse(client, fakeLocal(), { courseId: "course-1", submission })).rejects.toMatchObject({
      name: "MarketplaceSignedOutError",
    });
    expect(fake.seen).toHaveLength(0);
  });

  it("refuses an oversize package under the contract's name, before the network", async () => {
    const local = fakeLocal({ exportRelease: vi.fn(async () => new Uint8Array(33_554_433)) });
    const { client, seen } = await signedInClient({
      "POST /courses/course-1/listings": () => reply(201, ownerListingBody),
    });
    await expect(client.uploadReleasePackage("rel-1", new Uint8Array(33_554_433))).rejects.toMatchObject({
      name: "MarketplaceHttpError",
      status: 413,
      code: "payload_too_large",
    });
    expect(local.exportRelease).not.toHaveBeenCalled();
    expect(seen).toHaveLength(0);
  });

  it("surfaces the service's refusals by their contract codes", async () => {
    const { client } = await signedInClient({
      "POST /courses/course-1/listings": () => reply(403, { code: "forbidden", message: "The creator role is required." }),
      "PUT /releases/rel-1/package": () => reply(422, { code: "invalid_package", message: "assets must be empty in v1." }),
    });
    await expect(client.submitListing("course-1", submission)).rejects.toMatchObject({ status: 403, code: "forbidden" });
    await expect(client.uploadReleasePackage("rel-1", PACKAGE_BYTES)).rejects.toMatchObject({ status: 422, code: "invalid_package" });
  });
});

describe("discover and library", () => {
  it("searches the public catalog with no token, and reads entitlements with one", async () => {
    const { client, seen } = await signedInClient({
      "GET /catalog/listings": () => reply(200, { items: [listingBody], next_cursor: null, total: 1 }),
      "GET /entitlements": () => reply(200, { items: [entitlementBody], next_cursor: null }),
    });

    const page = await client.searchCatalogListings({ q: "zig basics", limit: 20 });
    expect(page.items[0]).toMatchObject({ id: "lst-1", title: "Zig Basics", creator: { display_name: "Mina" } });
    const search = seen[0];
    expect(search.url.search).toContain("q=zig+basics");
    expect(search.url.search).toContain("limit=20");
    expect(search.headers.has("authorization"), "a public read never carries a token").toBe(false);
    expect(search.init.credentials).toBe("omit");

    const library = await client.listEntitlements({ limit: 50 });
    expect(library.items[0]).toMatchObject({ id: "ent-1", status: "active", listing: { id: "lst-1" } });
    expect(seen[1].headers.get("authorization")).toBe("Bearer access-1");
  });

  it("an unset origin chooses no transport at all: nothing is sent anywhere", async () => {
    for (const raw of [undefined, "", "not a url", "http://market.example"]) {
      const choice = chooseMarketplaceTransport({ base: resolveMarketplaceBase(raw) });
      expect(choice.chosen, String(raw)).toBe(false);
    }
    expect(resolveMarketplaceBase(undefined)).toEqual({ url: "", problem: "unset" });
  });
});

describe("install: statements first, verification, then the local import", () => {
  it("downloads and imports the exact bytes when both signatures verify against the pinned key", async () => {
    const pair = await signingPair();
    const local = fakeLocal();
    const { client, seen } = await signedInClient({
      "GET /entitlements/ent-1/package/statements": () => statementsReply(pair),
      "GET /entitlements/ent-1/package": () => new Response(PACKAGE_BYTES as BodyInit, { status: 200, headers: { "Content-Type": "application/zip" } }),
    });

    const result = await installEntitlement(client, local, "ent-1", { publicKey: pair.publicKey, keyId: "test-key-1" });

    expect(result).toEqual({ courseId: "course-imported" });
    expect(Array.from(vi.mocked(local.importPackage).mock.calls[0][0])).toEqual(Array.from(PACKAGE_BYTES));
    expect(seen.map(call => `${call.method} ${call.url.pathname}`)).toEqual([
      "GET /api/v1/entitlements/ent-1/package/statements",
      "GET /api/v1/entitlements/ent-1/package",
    ]);
    for (const call of seen) {
      expect(call.headers.get("authorization")).toBe("Bearer access-1");
      expect(call.init.credentials).toBe("omit");
    }
  });

  it("refuses a tampered download by digest and never imports", async () => {
    const pair = await signingPair();
    const local = fakeLocal();
    const { client } = await signedInClient({
      "GET /entitlements/ent-1/package/statements": () => statementsReply(pair),
      "GET /entitlements/ent-1/package": () => new Response(new TextEncoder().encode("tampered") as BodyInit, { status: 200 }),
    });
    await expect(installEntitlement(client, local, "ent-1", { publicKey: pair.publicKey, keyId: "test-key-1" })).rejects.toMatchObject({
      name: "MarketplaceInstallError",
      code: "package_digest_mismatch",
    });
    expect(local.importPackage).not.toHaveBeenCalled();
  });

  it("refuses statements signed by another key, and builds with no pinned key at all", async () => {
    const pair = await signingPair();
    const other = await signingPair();
    const local = fakeLocal();
    const { client } = await signedInClient({
      "GET /entitlements/ent-1/package/statements": () => statementsReply(pair),
      "GET /entitlements/ent-1/package": () => new Response(PACKAGE_BYTES as BodyInit, { status: 200 }),
    });
    await expect(installEntitlement(client, local, "ent-1", { publicKey: other.publicKey, keyId: "test-key-1" })).rejects.toMatchObject({
      code: "package_statement_signature_invalid",
    });
    await expect(installEntitlement(client, local, "ent-1", null)).rejects.toBeInstanceOf(MarketplaceInstallError);
    await expect(installEntitlement(client, local, "ent-1", resolveMarketplaceSigningKey("not-a-key", null))).rejects.toMatchObject({
      code: "signing_key_not_pinned",
    });
    expect(local.importPackage).not.toHaveBeenCalled();
  });

  it("refuses a revoked download with the service's typed error", async () => {
    const { client } = await signedInClient({
      "GET /entitlements/ent-1/package": () => reply(403, { code: "forbidden", message: "This entitlement was revoked." }),
    });
    await expect(client.getEntitlementPackageBytes("ent-1")).rejects.toMatchObject({ status: 403, code: "forbidden" });
  });
});

async function statementsReply(pair: SigningPair) {
  return reply(200, await statementsBody(pair, PACKAGE_BYTES));
}

describe("the local half: export and import through this product's own API", () => {
  it("exports by job and download, imports by quarantine, scan and job — with local credentials only", async () => {
    setSession({ user: null, tenant: { id: "tenant-LOCAL", name: "Personal", kind: "personal" }, memberships: [], csrf_token: "local-csrf" });
    const localCalls: { url: string; init: RequestInit; headers: Headers }[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      localCalls.push({ url, init, headers: new Headers(init.headers) });
      const path = new URL(url, "http://local.test").pathname;
      if (path === "/api/v1/courses") return reply(200, { items: [{ id: "course-1", title: "Zig Basics", description: "d" }], next_cursor: null });
      if (path === "/api/v1/courses/course-1/releases") return reply(200, { items: [{ id: "rel-1", release_number: 3 }], next_cursor: null });
      if (path === "/api/v1/releases/rel-1/exports") return reply(200, { id: "job-export", state: "queued" });
      if (path === "/api/v1/jobs/job-export") return reply(200, { id: "job-export", state: "succeeded", result_ref: { kind: "export", id: "res-export" } });
      if (path === "/api/v1/packages/results/res-export/download") return new Response(PACKAGE_BYTES as BodyInit, { status: 200 });
      if (path === "/api/v1/assets") return reply(200, { id: "asset-1", status: "pending" });
      if (path === "/api/v1/assets/asset-1/scan") return reply(200, { id: "job-scan", state: "queued" });
      if (path === "/api/v1/jobs/job-scan") return reply(200, { id: "job-scan", state: "succeeded", result_ref: { kind: "scan", id: "res-scan" } });
      if (path === "/api/v1/assets/asset-1") return reply(200, { id: "asset-1", status: "approved" });
      if (path === "/api/v1/packages/imports") return reply(200, { id: "job-import", state: "queued" });
      if (path === "/api/v1/jobs/job-import") return reply(200, { id: "job-import", state: "succeeded", result_ref: { kind: "import", id: "res-import" } });
      if (path === "/api/v1/packages/results/res-import") return reply(200, { id: "res-import", operation: "import", course_id: "course-imported", asset_count: 0 });
      return reply(404, { code: "not_found", message: `no local route ${path}` });
    });
    vi.stubGlobal("fetch", fetchImpl);

    expect((await localPackageOps.listCourses())[0]).toMatchObject({ id: "course-1" });
    expect((await localPackageOps.listReleases("course-1"))[0]).toMatchObject({ id: "rel-1", label: "Release 3" });
    expect(Array.from(await localPackageOps.exportRelease("rel-1"))).toEqual(Array.from(PACKAGE_BYTES));
    expect(await localPackageOps.importPackage(PACKAGE_BYTES)).toEqual({ courseId: "course-imported" });

    for (const call of localCalls) {
      expect(call.url.startsWith("/api/v1/"), call.url).toBe(true);
      expect(call.url).not.toContain(BASE);
      expect(call.headers.has("authorization"), `${call.url} carries no marketplace bearer`).toBe(false);
      const everything = JSON.stringify([call.url, [...call.headers.entries()]]);
      expect(everything).not.toContain("access-1");
    }
    const download = localCalls.find(call => call.url === "/api/v1/packages/results/res-export/download");
    expect(download?.init.credentials).toBe("include");
    expect(download?.headers.get("x-tenant-id")).toBe("tenant-LOCAL");
    const upload = localCalls.find(call => call.url === "/api/v1/assets");
    expect(upload?.init.credentials).toBe("include");
    expect(upload?.headers.get("x-csrf-token")).toBe("local-csrf");
    expect(upload?.headers.get("x-tenant-id")).toBe("tenant-LOCAL");
    expect(upload?.headers.get("x-filename")).toBe("marketplace.coursepkg");
    expect(upload?.init.body).toBeInstanceOf(Blob);
    expect((upload?.init.body as Blob).type).toBe("application/zip");
  });

  it("tolerates a job that becomes visible a poll or two after enqueue", async () => {
    setSession({ user: null, tenant: { id: "tenant-LOCAL", name: "Personal", kind: "personal" }, memberships: [], csrf_token: "local-csrf" });
    let polls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const path = new URL(url, "http://local.test").pathname;
      if (path === "/api/v1/releases/rel-1/exports") return reply(200, { id: "job-export", state: "queued" });
      if (path === "/api/v1/jobs/job-export") {
        polls++;
        if (polls <= 2) return reply(404, { code: "not_found", message: "Not found" });
        return reply(200, { id: "job-export", state: "succeeded", result_ref: { kind: "export", id: "res-export" } });
      }
      if (path === "/api/v1/packages/results/res-export/download") return new Response(PACKAGE_BYTES as BodyInit, { status: 200 });
      return reply(404, { code: "not_found", message: `no local route ${path}` });
    }));

    expect(Array.from(await localPackageOps.exportRelease("rel-1"))).toEqual(Array.from(PACKAGE_BYTES));
    expect(polls).toBe(3);
  });

  it("surfaces a job that never becomes visible", async () => {
    setSession({ user: null, tenant: { id: "tenant-LOCAL", name: "Personal", kind: "personal" }, memberships: [], csrf_token: "local-csrf" });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const path = new URL(url, "http://local.test").pathname;
      if (path === "/api/v1/releases/rel-1/exports") return reply(200, { id: "job-export", state: "queued" });
      return reply(404, { code: "not_found", message: "Not found" });
    }));

    await expect(localPackageOps.exportRelease("rel-1")).rejects.toBeInstanceOf(PlatformApiError);
    await expect(localPackageOps.exportRelease("rel-1")).rejects.toMatchObject({ status: 404 });
  }, 20_000);
});

describe("catalog detail parsing", () => {
  it("accepts the empty description a listing submitted without one reads back with", async () => {
    const { client } = await signedInClient({
      "GET /catalog/listings/lst-1": () => reply(200, listingDetailBody),
    });

    const detail = await client.getCatalogListing("lst-1");

    expect(detail).toMatchObject({ id: "lst-1", title: "Zig Basics", description: "" });
    expect(detail.current_release.version).toBe("1.0.0");
  });
});
