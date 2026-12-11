import { webcrypto } from "node:crypto";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import MarketplaceAccountCard from "@/features/settings/sections/marketplace/MarketplaceAccountCard";
import type { LocalPackageOps } from "@/features/settings/sections/marketplace/publish-install";
import { createMarketplaceAccount } from "@/shared/api/marketplace/account-state";
import { resolveMarketplaceBase } from "@/shared/api/marketplace/config";
import {
  BASE,
  accountBody,
  clientFor,
  deviceCodeBody,
  entitlementBody,
  fakeMarketplace,
  listingBody,
  noSleep,
  PACKAGE_BYTES,
  reply,
  sessionBody,
  signingPair,
  statementsBody,
  tokenBody,
  type Route,
} from "./support";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? key.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name] ?? "")) : key,
    i18n: { language: "en" },
  }),
}));

if (!globalThis.crypto?.subtle) vi.stubGlobal("crypto", webcrypto);

afterEach(() => {
  delete (window as { mytutorosDesktop?: unknown }).mytutorosDesktop;
  delete process.env.NEXT_PUBLIC_MARKETPLACE_SIGNING_PUBLIC_KEY;
  delete process.env.NEXT_PUBLIC_MARKETPLACE_SIGNING_KEY_ID;
  vi.unstubAllGlobals();
  if (!globalThis.crypto?.subtle) vi.stubGlobal("crypto", webcrypto);
});

async function setup(routes: Record<string, Route>, local: LocalPackageOps) {
  const fake = fakeMarketplace(routes);
  const { client, store } = clientFor(fake.fetchImpl);
  const controller = createMarketplaceAccount({
    base: resolveMarketplaceBase(BASE),
    client,
    poll: { sleep: noSleep },
  });
  render(<MarketplaceAccountCard controller={controller} loadLocalPackage={async () => local} />);
  fireEvent.click(await screen.findByRole("button", { name: "Sign in to the marketplace" }));
  return { ...fake, client, store, controller };
}

const signInRoutes: Record<string, Route> = {
  "POST /auth/device/code": () => reply(200, deviceCodeBody),
  "POST /auth/device/token": () => reply(200, tokenBody(1)),
  "GET /auth/session": () => reply(200, sessionBody),
  "GET /auth/me": () => reply(200, accountBody),
};

function fakeLocal(): LocalPackageOps {
  return {
    listCourses: vi.fn(async () => [{ id: "course-1", title: "Zig Basics", description: "Systems programming with Zig." }]),
    listReleases: vi.fn(async () => [{ id: "rel-1", label: "Release 1" }]),
    exportRelease: vi.fn(async () => PACKAGE_BYTES),
    importPackage: vi.fn(async () => ({ courseId: "course-imported" })),
  };
}

describe("Marketplace account card: publish, discover and install", () => {
  it("shows no publish surface while signed out, and the panel once signed in", async () => {
    const fake = fakeMarketplace(signInRoutes);
    const { client } = clientFor(fake.fetchImpl);
    const controller = createMarketplaceAccount({ base: resolveMarketplaceBase(BASE), client, poll: { sleep: noSleep } });
    render(<MarketplaceAccountCard controller={controller} loadLocalPackage={async () => fakeLocal()} />);

    expect(await screen.findByText("You are not signed in to the marketplace.")).toBeInTheDocument();
    expect(screen.queryByText("Publish and install from the marketplace")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Sign in to the marketplace" }));
    expect(await screen.findByText("Publish and install from the marketplace")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Publish to the marketplace" })).toBeInTheDocument();
  });

  it("finds a listing through the public search and installs a verified entitlement locally", async () => {
    const pair = await signingPair();
    process.env.NEXT_PUBLIC_MARKETPLACE_SIGNING_PUBLIC_KEY = pair.publicKey;
    process.env.NEXT_PUBLIC_MARKETPLACE_SIGNING_KEY_ID = "test-key-1";
    const local = fakeLocal();
    const { controller } = await setup(
      {
        ...signInRoutes,
        "GET /catalog/listings": () => reply(200, { items: [listingBody], next_cursor: null, total: 1 }),
        "GET /entitlements": () => reply(200, { items: [entitlementBody], next_cursor: null }),
        "GET /entitlements/ent-1/package/statements": async () => reply(200, await statementsBody(pair, PACKAGE_BYTES)),
        "GET /entitlements/ent-1/package": () => new Response(PACKAGE_BYTES as BodyInit, { status: 200 }),
      },
      local,
    );
    expect(await screen.findByText("Publish and install from the marketplace")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search titles, topics or creators"), { target: { value: "zig" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText(/Zig Basics/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load my library" }));
    expect(await screen.findByText(/Zig Basics/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    await waitFor(() => expect(local.importPackage).toHaveBeenCalled());
    expect(Array.from(vi.mocked(local.importPackage).mock.calls[0][0])).toEqual(Array.from(PACKAGE_BYTES));
    expect(await screen.findByText(/Installed\. Open the imported draft\./)).toBeInTheDocument();
    expect(controller.getState().phase).toBe("signed-in");
  });

  it("says when this build pins no signing key, and imports nothing", async () => {
    const pair = await signingPair();
    const local = fakeLocal();
    await setup(
      {
        ...signInRoutes,
        "GET /entitlements": () => reply(200, { items: [entitlementBody], next_cursor: null }),
        "GET /entitlements/ent-1/package/statements": async () => reply(200, await statementsBody(pair, PACKAGE_BYTES)),
        "GET /entitlements/ent-1/package": () => new Response(PACKAGE_BYTES as BodyInit, { status: 200 }),
      },
      local,
    );
    expect(await screen.findByText("Publish and install from the marketplace")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load my library" }));
    fireEvent.click(await screen.findByRole("button", { name: "Install" }));
    expect(await screen.findByText(/could not be verified/)).toBeInTheDocument();
    expect(local.importPackage).not.toHaveBeenCalled();
  });
});
