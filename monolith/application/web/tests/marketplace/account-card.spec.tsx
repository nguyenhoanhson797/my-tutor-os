import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import MarketplaceAccountCard from "@/features/settings/sections/marketplace/MarketplaceAccountCard";
import { createMarketplaceAccount, marketplaceAccount } from "@/shared/api/marketplace/account-state";
import { resolveMarketplaceBase } from "@/shared/api/marketplace/config";
import type { Route } from "./support";
import {
  BASE,
  accountBody,
  clientFor,
  deviceCodeBody,
  fakeMarketplace,
  noSleep,
  reply,
  sessionBody,
  sleepUntilAborted,
  storedTokens,
  tokenBody,
} from "./support";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? key.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name] ?? "")) : key,
    i18n: { language: "en" },
  }),
}));

afterEach(() => {
  delete (window as { mytutorosDesktop?: unknown }).mytutorosDesktop;
  Reflect.deleteProperty(navigator, "clipboard");
  vi.unstubAllGlobals();
});

function setup(routes: Record<string, Route>, options: { waitForever?: boolean } = {}) {
  const fake = fakeMarketplace(routes);
  const { client, store } = clientFor(fake.fetchImpl);
  const controller = createMarketplaceAccount({
    base: resolveMarketplaceBase(BASE),
    client,
    poll: { sleep: options.waitForever ? sleepUntilAborted : noSleep },
  });
  render(<MarketplaceAccountCard controller={controller} />);
  return { ...fake, client, store, controller };
}

const signInRoutes: Record<string, Route> = {
  "POST /auth/device/code": () => reply(200, deviceCodeBody),
  "GET /auth/session": () => reply(200, sessionBody),
  "GET /auth/me": () => reply(200, accountBody),
};

async function startSignIn() {
  fireEvent.click(await screen.findByRole("button", { name: "Sign in to the marketplace" }));
}

describe("Marketplace account card: no marketplace in this build", () => {
  it("explains that nothing is connected, offers no sign-in, and makes no request", async () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    const controller = createMarketplaceAccount({ base: resolveMarketplaceBase(undefined) });
    render(<MarketplaceAccountCard controller={controller} />);

    expect(await screen.findByText("This build has no marketplace connected.")).toBeInTheDocument();
    expect(screen.getByText("Everything on this device works without it.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    await controller.restore();
    await controller.startSignIn();
    expect(spy).not.toHaveBeenCalled();
    expect(controller.getState()).toEqual({ phase: "unavailable", reason: "unset" });
  });

  it("is what the page gets by default: NEXT_PUBLIC_MARKETPLACE_URL unset means unavailable", () => {
    expect(process.env.NEXT_PUBLIC_MARKETPLACE_URL ?? "").toBe("");
    expect(marketplaceAccount().getState()).toEqual({ phase: "unavailable", reason: "unset" });
  });

  it("says why when the configured address cannot be used", () => {
    expect(createMarketplaceAccount({ base: resolveMarketplaceBase("not a url") }).getState()).toEqual({ phase: "unavailable", reason: "invalid" });
    expect(createMarketplaceAccount({ base: resolveMarketplaceBase("http://market.example") }).getState()).toEqual({ phase: "unavailable", reason: "insecure" });
  });
});

describe("Marketplace account card: asking for a code", () => {
  it("renders the user code and the link to open, and never the device code", async () => {
    const { seen, controller } = setup(signInRoutes, { waitForever: true });
    expect(await screen.findByText("You are not signed in to the marketplace.")).toBeInTheDocument();

    await startSignIn();

    expect(await screen.findByTestId("marketplace-user-code")).toHaveTextContent("BCDF-GHJK");
    expect(screen.getByRole("button", { name: "Open the marketplace page" })).toBeInTheDocument();
    expect(screen.getByText("Opens market.test in your browser.")).toBeInTheDocument();
    expect(screen.getByText(/Waiting for you to approve the sign-in/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("dev-SECRET-code");
    expect(seen[0].method).toBe("POST");
    expect(seen[0].body).toEqual({ client_id: "mytutoros-web", device_name: "MyTutorOS web" });
    expect(seen[0].headers.has("authorization")).toBe(false);
    act(() => controller.cancelSignIn());
  });

  it("opens the verification page in the system browser, not in the app", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const { controller } = setup(signInRoutes, { waitForever: true });
    await startSignIn();
    fireEvent.click(await screen.findByRole("button", { name: "Open the marketplace page" }));
    expect(open).toHaveBeenCalledWith(deviceCodeBody.verification_uri_complete, "_blank", "noopener,noreferrer");
    expect(document.querySelector("iframe, webview")).toBeNull();
    act(() => controller.cancelSignIn());
  });

  it("hands the page to the desktop shell's own bridge when it has one", async () => {
    const openExternal = vi.fn();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    (window as { mytutorosDesktop?: unknown }).mytutorosDesktop = { openExternal };
    const { controller } = setup(signInRoutes, { waitForever: true });
    await startSignIn();
    fireEvent.click(await screen.findByRole("button", { name: "Open the marketplace page" }));
    expect(openExternal).toHaveBeenCalledWith(deviceCodeBody.verification_uri_complete);
    expect(open).not.toHaveBeenCalled();
    act(() => controller.cancelSignIn());
  });

  it("copies the user code", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { controller } = setup(signInRoutes, { waitForever: true });
    await startSignIn();
    fireEvent.click(await screen.findByRole("button", { name: "Copy code" }));
    expect(writeText).toHaveBeenCalledWith("BCDF-GHJK");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    act(() => controller.cancelSignIn());
  });

  it("returns to signed out when the person cancels, leaving no tokens behind", async () => {
    const { controller, store } = setup(signInRoutes, { waitForever: true });
    await startSignIn();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Sign in to the marketplace" })).toBeInTheDocument();
    expect(controller.getState()).toEqual({ phase: "signed-out", notice: null });
    expect(await store.load()).toBeNull();
  });

  it("says so when the marketplace cannot be reached for a code", async () => {
    const failing = vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) as unknown as typeof fetch;
    const { client } = clientFor(failing);
    const controller = createMarketplaceAccount({ base: resolveMarketplaceBase(BASE), client });
    render(<MarketplaceAccountCard controller={controller} />);
    await startSignIn();
    expect(await screen.findByText("The marketplace could not be reached. Check your connection and try again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in to the marketplace" })).toBeInTheDocument();
  });
});

describe("Marketplace account card: waiting for approval", () => {
  it.each([
    ["access_denied", "The sign-in was refused in the browser. Start again if that was a mistake."],
    ["expired_token", "The code expired before it was approved. Start again to get a new one."],
    ["invalid_grant", "That code is no longer valid. Start again to get a new one."],
  ])("stops and shows why on %s", async (error, message) => {
    const polls = vi.fn(() => reply(400, { error }));
    const { store } = setup({ ...signInRoutes, "POST /auth/device/token": polls });
    await startSignIn();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in to the marketplace" })).toBeInTheDocument();
    expect(polls).toHaveBeenCalledTimes(1);
    expect(await store.load()).toBeNull();
  });

  it("stays on the code through authorization_pending, then signs in on approval and shows /auth/me", async () => {
    let polls = 0;
    const { seen, store } = setup({
      ...signInRoutes,
      "POST /auth/device/token": () => (++polls < 3 ? reply(400, { error: "authorization_pending" }) : reply(200, tokenBody(1))),
    });
    await startSignIn();

    expect(await screen.findByTestId("marketplace-account-name")).toHaveTextContent("Linh Tran");
    expect(screen.getByTestId("marketplace-account-email")).toHaveTextContent("linh@example.test");
    expect(screen.getByText("Buyer")).toBeInTheDocument();
    expect(screen.getByText("Signed in on MyTutorOS web.", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("Your marketplace sign-in is kept in memory only. You will need to sign in again after this page reloads.")).toBeInTheDocument();
    expect(screen.getByTestId("marketplace-account")).toHaveAttribute("data-phase", "signed-in");

    expect(polls).toBe(3);
    const me = seen.find(call => call.url.pathname.endsWith("/auth/me"));
    expect(me?.headers.get("authorization")).toBe("Bearer access-1");
    expect(seen.some(call => call.url.pathname.endsWith("/auth/session"))).toBe(true);
    expect(await store.load()).toMatchObject({ accessToken: "access-1", refreshToken: "refresh-1", accountId: "acc_0004" });
  });
});

describe("Marketplace account card: a stored session", () => {
  it("is confirmed when the card opens and shown as signed in", async () => {
    const fake = fakeMarketplace(signInRoutes);
    const { client, store } = clientFor(fake.fetchImpl);
    await store.save(storedTokens(1));
    const controller = createMarketplaceAccount({ base: resolveMarketplaceBase(BASE), client });
    render(<MarketplaceAccountCard controller={controller} />);
    expect(await screen.findByTestId("marketplace-account-name")).toHaveTextContent("Linh Tran");
  });

  it("keeps the tokens and offers a retry when the marketplace cannot be reached", async () => {
    const offline = vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) as unknown as typeof fetch;
    const { client, store } = clientFor(offline);
    await store.save(storedTokens(1));
    const controller = createMarketplaceAccount({ base: resolveMarketplaceBase(BASE), client });
    render(<MarketplaceAccountCard controller={controller} />);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(controller.getState().phase).toBe("offline");
    expect(await store.load()).not.toBeNull();
  });

  it("signs the person out, with a reason, when the service refuses the session", async () => {
    const fake = fakeMarketplace({
      "GET /auth/session": () => reply(401, { code: "unauthorized", message: "expired" }),
      "POST /auth/refresh": () => reply(401, { code: "unauthorized", message: "revoked" }),
    });
    const { client, store } = clientFor(fake.fetchImpl);
    await store.save(storedTokens(1));
    const controller = createMarketplaceAccount({ base: resolveMarketplaceBase(BASE), client });
    render(<MarketplaceAccountCard controller={controller} />);
    expect(await screen.findByText("Your marketplace session ended. Sign in again to continue.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in to the marketplace" })).toBeInTheDocument();
    expect(await store.load()).toBeNull();
  });
});

describe("Marketplace account card: signing out", () => {
  it("forgets the tokens and returns to signed out, without any request to the marketplace", async () => {
    const fake = fakeMarketplace(signInRoutes);
    const { client, store } = clientFor(fake.fetchImpl);
    await store.save(storedTokens(1));
    const controller = createMarketplaceAccount({ base: resolveMarketplaceBase(BASE), client });
    render(<MarketplaceAccountCard controller={controller} />);
    await screen.findByTestId("marketplace-account-name");
    const before = fake.seen.length;

    fireEvent.click(screen.getByRole("button", { name: "Sign out of the marketplace" }));

    await waitFor(() => expect(screen.getByTestId("marketplace-account")).toHaveAttribute("data-phase", "signed-out"));
    expect(await store.load()).toBeNull();
    expect(await client.hasTokens()).toBe(false);
    expect(screen.queryByTestId("marketplace-account-name")).toBeNull();
    expect(fake.seen).toHaveLength(before);
  });
});
