import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProductAppShell } from "@/features/product-shell/ProductAppShell";
import { invalidateSession } from "@/features/platform/api";
import { invalidateUiContext } from "@/features/platform/ui-context";
import type { SessionView } from "@/features/platform/contracts";
import { uiContext } from "@/tests/ui-context/fixtures";

const state = vi.hoisted(() => ({ pathname: "/discover", push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ push: state.push, replace: vi.fn() }),
}));
vi.mock("@/context/AppShellContext", () => ({ useAppShell: () => ({ theme: "snow", setTheme: vi.fn() }) }));
vi.mock("@/features/learner-home/notifications/TopBarNotifications", () => ({
  TopBarNotifications: () => null,
}));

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

describe("Discover under the one shell", () => {
  it("shows sign-in actions and the anonymous Discover-only rail to a visitor", async () => {
    await renderDiscover();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
    expect(screen.getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/signup");
    const nav = screen.getByRole("navigation", { name: "Product navigation" });
    expect(within(nav).getAllByRole("link").map(link => link.textContent)).toEqual(["Discover"]);
    expect(within(nav).getByRole("link", { name: "Discover" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).queryByRole("link", { name: "My Courses" })).toBeNull();
  });

  it("replaces sign-in actions with the account menu once signed in", async () => {
    currentSession = signedIn;
    currentContext = uiContext();
    await renderDiscover();
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Create account" })).toBeNull();
    const nav = screen.getByRole("navigation", { name: "Product navigation" });
    expect(within(nav).getByRole("link", { name: "Discover" })).toHaveAttribute("aria-current", "page");
    // The Discover mode is active, so its sections are the only ones painted;
    // Learn's sections return when the actor is in the Learn mode.
    expect(within(nav).queryByRole("link", { name: "My Courses" })).toBeNull();
    expect(within(nav).getAllByRole("link").map(link => link.getAttribute("href"))).toEqual([
      "/learn/today",
      "/create",
      "/discover",
    ]);
  });

  it("sends a search to the Search page with the query in q", async () => {
    await renderDiscover();
    const input = screen.getByRole("searchbox", { name: "Search courses, lessons, or topics" });
    fireEvent.change(input, { target: { value: "algebra" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", keyCode: 13 });
    expect(state.push).toHaveBeenCalledWith("/search?q=algebra");
  });
});
