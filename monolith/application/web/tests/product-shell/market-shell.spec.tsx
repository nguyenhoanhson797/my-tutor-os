import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProductAppShell } from "@/features/product-shell/ProductAppShell";
import { invalidateSession } from "@/shared/api/platform";
import { invalidateUiContext } from "@/features/platform/ui-context";
import type { SessionView } from "@/shared/contracts/platform";
import { uiContext } from "@/tests/ui-context/fixtures";

const state = vi.hoisted(() => ({ pathname: "/discover", push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ push: state.push, replace: vi.fn() }),
}));
vi.mock("@/context/AppShellContext", () => ({ useAppShell: () => ({ theme: "snow", setTheme: vi.fn() }) }));

const anonymous: SessionView = {
  user: null,
  tenant: null,
  memberships: [],
  csrf_token: "anon-token",
  permissions: [],
};
const signedIn: SessionView = {
  user: { id: "user-1", email: "ada@example.test", display_name: "Ada Lovelace", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  csrf_token: "csrf",
  permissions: [],
};

let currentSession: SessionView = anonymous;
let currentContext: ReturnType<typeof uiContext> | null = null;

beforeEach(() => {
  state.pathname = "/discover";
  state.push.mockClear();
  currentSession = anonymous;
  currentContext = null;
  invalidateSession();
  invalidateUiContext();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/ui/bootstrap")) {
        return new Response(JSON.stringify({ session: currentSession, context: currentContext }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/ui/context") && currentContext) {
        return new Response(JSON.stringify(currentContext), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/ui/context")) return new Response("{}", { status: 401 });
      if (url.includes("/auth/session")) {
        return new Response(JSON.stringify(currentSession), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("{}", { status: 404 });
    }),
  );
});

async function renderDiscover() {
  render(<ProductAppShell><h1>Discover body</h1></ProductAppShell>);
  await screen.findByText("Discover body");
}

describe("Marketplace under the one shell", () => {
  it("shows sign-in actions and the Marketplace-only nav to a visitor", async () => {
    await renderDiscover();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
    expect(screen.getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/signup");
    const nav = screen.getByRole("navigation", { name: "Product navigation" });
    expect(within(nav).getAllByRole("link").map(link => link.textContent)).toEqual(["Marketplace"]);
    expect(within(nav).getByRole("link", { name: "Marketplace" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("navigation", { name: "Section navigation" })).toBeNull();
  });

  // The failure this pins: a signed-out visitor got a <main> nested in a <main> and two #platform-main.
  it("renders exactly one main landmark and one #platform-main for a visitor", async () => {
    await renderDiscover();
    expect(document.querySelectorAll("main")).toHaveLength(1);
    expect(document.querySelectorAll('[id="platform-main"]')).toHaveLength(1);
  });

  it("replaces sign-in actions with the account menu once signed in", async () => {
    currentSession = signedIn;
    currentContext = uiContext();
    await renderDiscover();
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Create account" })).toBeNull();
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
    // Destinations live in the icon rail from lg and in the section row below it; each marks Marketplace.
    expect(screen.queryByRole("navigation", { name: "Product navigation" })).toBeNull();
    const menus = screen.getAllByRole("navigation", { name: "Section navigation" });
    expect(menus).toHaveLength(2);
    for (const menu of menus) {
      expect(within(menu).getByRole("link", { name: "Marketplace" })).toHaveAttribute("aria-current", "page");
      expect(within(menu).getByRole("link", { name: "My tutor" })).not.toHaveAttribute("aria-current");
    }
  });

  it("sends a search to the Search page with the query in q", async () => {
    await renderDiscover();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const input = screen.getByRole("searchbox", { name: "Search the marketplace" });
    fireEvent.change(input, { target: { value: "algebra" } });
    fireEvent.submit(input.closest("form")!);
    expect(state.push).toHaveBeenCalledWith("/search?q=algebra");
  });
});

