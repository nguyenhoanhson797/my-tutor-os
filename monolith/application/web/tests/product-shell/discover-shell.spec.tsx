import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiscoverShell } from "@/features/product-shell/ProductAppShell";
import { invalidateSession, setSession } from "@/shared/api/platform";
import { invalidateUiContext } from "@/features/platform/ui-context";
import type { SessionView } from "@/shared/contracts/platform";
import { uiContext } from "@/tests/ui-context/fixtures";

const state = vi.hoisted(() => ({ pathname: "/discover", replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ replace: state.replace, push: state.push }),
}));
vi.mock("@/context/AppShellContext", () => ({
  useAppShell: () => ({
    theme: "snow",
    setTheme: vi.fn(),
    language: "en",
    setLanguage: vi.fn(),
  }),
}));

const signedIn: SessionView = {
  user: { id: "user-1", email: "ada@example.test", display_name: "Ada Lovelace", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  csrf_token: "csrf",
  permissions: [],
};

function json(value: unknown) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

let calls: string[];

beforeEach(() => {
  state.pathname = "/discover";
  state.replace.mockClear();
  state.push.mockClear();
  calls = [];
  invalidateSession();
  invalidateUiContext();
});

afterEach(() => {
  // The spec's afterEach runs before the setup file's cleanup(), so the shell is
  // still mounted here: clearing the session store notifies its listener, and
  // that update must be inside act or React warns.
  act(() => {
    invalidateSession();
    invalidateUiContext();
  });
});

function renderDiscover() {
  const result = render(
    <DiscoverShell>
      <h1>Discover body</h1>
    </DiscoverShell>,
  );
  // Mounting DiscoverShell kicks off its quiet background session read. The
  // sibling shell specs await a post-render query so the promise's state
  // update lands inside act; without that the store listener fires outside it.
  return screen.findByText("Discover body").then(() => result);
}

describe("DiscoverShell for anonymous Marketplace visitors", () => {
  it("paints the catalog chrome immediately without waiting for the session and without a context gate", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        calls.push(String(input));
        // The background session read never settles: the catalog must not wait on it.
        return new Promise<Response>(() => undefined);
      }),
    );

    const { container } = await renderDiscover();
    expect(screen.getByText("Discover body")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
    expect(screen.getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/signup");
    const nav = screen.getByRole("navigation", { name: "Product navigation" });
    expect(within(nav).getAllByRole("link").map(link => link.textContent)).toEqual(["Marketplace"]);
    // No skeleton, no connection card, and nothing from the signed-in gate.
    expect(screen.queryByText("Loading your workspace.")).toBeNull();
    expect(screen.queryByText("Unable to connect")).toBeNull();
    expect(screen.queryByText("The workspace could not be loaded")).toBeNull();
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(container.querySelectorAll('[id="platform-main"]')).toHaveLength(1);

    // One quiet session read; the gate's bootstrap aggregate is never requested.
    await waitFor(() => expect(calls).toContain("/api/v1/auth/session"));
    expect(calls).toHaveLength(1);
    expect(calls.some(url => url.includes("/ui/bootstrap"))).toBe(false);
    expect(calls.some(url => url.includes("/ui/context"))).toBe(false);
    expect(state.replace).not.toHaveBeenCalled();
  });

  it("upgrades to the signed-in shell when the one background session read returns a user", async () => {
    let release: (() => void) | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.includes("/ui/bootstrap")) return Promise.resolve(json({ session: signedIn, context: uiContext() }));
        if (url.includes("/ui/context")) return Promise.resolve(json(uiContext()));
        if (url.endsWith("/auth/session")) {
          return new Promise<Response>(resolve => {
            release = () => resolve(json(signedIn));
          });
        }
        return Promise.resolve(json({}));
      }),
    );

    await renderDiscover();
    // Before the background read answers, the anonymous catalog is already usable.
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
    expect(screen.getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/signup");
    expect(screen.queryByText("Loading your workspace.")).toBeNull();

    await act(async () => {
      release?.();
    });
    expect(await screen.findByRole("button", { name: /^Account/ })).toBeInTheDocument();
    // The signed-in shell paints its compiled rail from the context it now reads.
    await waitFor(() => expect(calls.some(url => url.includes("/ui/bootstrap") || url.includes("/ui/context"))).toBe(true));
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Create account" })).toBeNull();
    const menus = screen.getAllByRole("navigation", { name: "Section navigation" });
    expect(menus).toHaveLength(2);
    for (const menu of menus) {
      expect(within(menu).getByRole("link", { name: "Marketplace" })).toHaveAttribute("aria-current", "page");
    }
    // The catalog is public: the upgrade never redirects.
    expect(state.replace).not.toHaveBeenCalled();
  });

  it("uses a cached session from a previous route without flashing the anonymous catalog", async () => {
    setSession(signedIn);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.includes("/ui/bootstrap")) return json({ session: signedIn, context: uiContext() });
        if (url.includes("/ui/context")) return json(uiContext());
        if (url.endsWith("/auth/session")) return json(signedIn);
        return json({});
      }),
    );

    await renderDiscover();
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(await screen.findByRole("button", { name: /^Account/ })).toBeInTheDocument();
    expect(await screen.findByText("Discover body")).toBeInTheDocument();
    await waitFor(() => expect(calls.some(url => url.includes("/ui/bootstrap") || url.includes("/ui/context"))).toBe(true));
    expect(state.replace).not.toHaveBeenCalled();
  });

  it("keeps the anonymous catalog up when the background session read fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        calls.push(String(input));
        throw new TypeError("Failed to fetch");
      }),
    );

    renderDiscover();
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
    expect(screen.getByText("Discover body")).toBeInTheDocument();
    expect(screen.queryByText("Unable to connect")).toBeNull();
    expect(screen.queryByText("Loading your workspace.")).toBeNull();
    // Exactly one session read, no bootstrap and no context read, no redirect.
    expect(calls).toEqual(["/api/v1/auth/session"]);
    expect(calls.some(url => url.includes("/ui/context"))).toBe(false);
    expect(state.replace).not.toHaveBeenCalled();
  });
});
