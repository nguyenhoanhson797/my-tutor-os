import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SubNav } from "@/features/app-shell/SubNav";
import { TopNav } from "@/features/app-shell/TopNav";
import { anonymousNav, navFromContext, type ShellNav } from "@/features/app-shell/nav";
import { uiContext } from "@/tests/ui-context/fixtures";

const state = vi.hoisted(() => ({ pathname: "/learn/courses", push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ push: state.push, replace: vi.fn() }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options?.count === undefined ? key : key.replace("{{count}}", String(options.count)),
    i18n: { language: "en" },
  }),
}));
const notifications = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/features/learner-home/notifications/TopBarNotifications", () => ({
  useNotifications: () => ({
    items: [],
    count: notifications.count,
    loading: false,
    busy: false,
    error: null,
    refresh: () => undefined,
    markAll: () => undefined,
  }),
}));

afterEach(() => {
  cleanup();
  state.pathname = "/learn/courses";
  notifications.count = 0;
});

function renderTopNav(nav: ShellNav, props: Partial<React.ComponentProps<typeof TopNav>> = {}) {
  return render(<TopNav nav={nav} userName="Ada Learner" onSignOut={() => undefined} {...props} />);
}

describe("TopNav — Learn, Marketplace, Account", () => {
  it("renders the two destinations as links and Account as a menu button", () => {
    renderTopNav(navFromContext(uiContext(), "/learn/courses"));
    const nav = screen.getByRole("navigation", { name: "Product navigation" });
    expect(within(nav).getAllByRole("link").map(link => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Learn", "/learn/today"],
      ["Marketplace", "/discover"],
    ]);
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
  });

  it("marks the current destination, as a filled pill with the theme's edge", () => {
    renderTopNav(navFromContext(uiContext(), "/learn/courses"));
    const learn = screen.getByRole("link", { name: "Learn" });
    expect(learn).toHaveAttribute("aria-current", "page");
    expect(learn).toHaveClass("bg-primary", "text-primary-foreground", "ring-2", "ring-inset", "ring-control-filled");
    const market = screen.getByRole("link", { name: "Marketplace" });
    expect(market).not.toHaveAttribute("aria-current");
    expect(market).not.toHaveClass("bg-primary");
  });

  it("takes its pill shape, height and padding from theme tokens, not fixed values", () => {
    renderTopNav(navFromContext(uiContext(), "/learn/courses"));
    const learn = screen.getByRole("link", { name: "Learn" });
    expect(learn).toHaveClass("rounded-nav", "h-control");
    expect(learn.className).not.toMatch(/\bh-\d|\brounded-(full|lg|xl|md)\b/);
  });

  it("brands the bar with the MyTutorOS logo, named by the link", () => {
    const { container } = renderTopNav(navFromContext(uiContext(), "/learn/courses"));
    expect(screen.getByRole("link", { name: "MyTutorOS" })).toHaveAttribute("href", "/learn/today");
    expect(container.querySelector('img[src="/brand/color-full.svg"]')).not.toBeNull();
  });

  it("highlights Account on an account route, not a tab", () => {
    renderTopNav(navFromContext(uiContext(), "/settings/profile"));
    expect(screen.getByRole("button", { name: "Account" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Learn" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "Marketplace" })).not.toHaveAttribute("aria-current");
  });

  it("shows sign-in actions and only the Marketplace to a visitor", () => {
    renderTopNav(anonymousNav(), { userName: "" });
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
    expect(screen.getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/signup");
    expect(screen.queryByRole("button", { name: "Account" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Learn" })).toBeNull();
  });
});

describe("TopNav search — an icon that expands", () => {
  it("expands in place, searches with the encoded query and ignores an empty one", () => {
    renderTopNav(navFromContext(uiContext(), "/learn/courses"));
    expect(screen.queryByRole("searchbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const input = screen.getByRole("searchbox", { name: "Search courses, lessons, or topics" });
    const form = input.closest("form")!;
    fireEvent.change(input, { target: { value: "  linear algebra " } });
    fireEvent.submit(form);
    expect(state.push).toHaveBeenCalledWith("/search?q=linear%20algebra");
    state.push.mockClear();
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.submit(form);
    expect(state.push).not.toHaveBeenCalled();
  });

  it("collapses on Escape", () => {
    renderTopNav(navFromContext(uiContext(), "/learn/courses"));
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
  });
});

describe("Account menu", () => {
  async function open(nav = navFromContext(uiContext(), "/learn/courses"), props = {}) {
    renderTopNav(nav, props);
    fireEvent.click(screen.getByRole("button", { name: /^Account/ }));
    await screen.findByRole("menuitem", { name: "Sign out" });
  }

  it("holds notifications, settings, account, workspaces and sign-out", async () => {
    await open();
    expect(screen.getByRole("menuitem", { name: /^Notifications/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
    expect(screen.getByRole("link", { name: "Account and data" })).toHaveAttribute("href", "/account");
    expect(screen.getByRole("link", { name: "Switch workspace" })).toHaveAttribute("href", "/workspaces");
    expect(screen.queryByRole("menuitem", { name: "Operate" })).toBeNull();
  });

  it("lists each workspace and switches on choice, with the active one marked", async () => {
    const context = uiContext();
    context.memberships = [
      { tenant_id: "tenant-1", name: "Personal", kind: "personal", role: "owner" },
      { tenant_id: "tenant-2", name: "Northwind", kind: "organization", role: "learner" },
    ];
    const onSwitchWorkspace = vi.fn();
    await open(navFromContext(context, "/learn/courses"), { onSwitchWorkspace });
    const personal = screen.getByRole("menuitem", { name: "Personal" });
    expect(personal.querySelector('[aria-current="true"]')).not.toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Northwind" }));
    expect(onSwitchWorkspace).toHaveBeenCalledWith("tenant-2");
  });

  it("offers the operator entry and Admin only when compiled", async () => {
    await open(navFromContext(uiContext({ operate: true }), "/learn/courses"), { admin: true });
    expect(screen.getByRole("link", { name: "Operate" })).toHaveAttribute("href", "/operator");
    expect(screen.getByRole("link", { name: "Admin" })).toHaveAttribute("href", "/platform-admin");
  });

  it("calls sign-out", async () => {
    const onSignOut = vi.fn();
    await open(undefined, { onSignOut });
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("carries the unread count on the trigger", () => {
    notifications.count = 3;
    renderTopNav(navFromContext(uiContext(), "/learn/courses"));
    expect(screen.getByRole("button", { name: "Account, 3 unread notifications" })).toBeInTheDocument();
  });
});

describe("SubNav — Learn's section row", () => {
  it("lists Learn's sections, then the Teaching group, marking the current page", () => {
    state.pathname = "/learn/courses/e1/lessons/l1";
    const nav = navFromContext(uiContext(), state.pathname);
    render(<SubNav nav={nav} />);
    const row = screen.getByRole("navigation", { name: "Section navigation" });
    expect(within(row).getAllByRole("link").map(link => link.textContent)).toEqual([
      "Today",
      "My Courses",
      "Paths",
      "Progress",
      "Studio",
      "Paths",
    ]);
    expect(within(row).getByText("Teaching")).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "My Courses" })).toHaveAttribute("aria-current", "page");
  });

  it("marks authored Paths, not Studio, on /create/paths", () => {
    state.pathname = "/create/paths";
    render(<SubNav nav={navFromContext(uiContext(), state.pathname)} />);
    const row = screen.getByRole("navigation", { name: "Section navigation" });
    const current = within(row).getAllByRole("link").filter(link => link.getAttribute("aria-current") === "page");
    expect(current.map(link => link.getAttribute("href"))).toEqual(["/create/paths"]);
  });

  it("leaves out the Teaching group when the server compiled no Create mode", () => {
    state.pathname = "/learn/today";
    render(<SubNav nav={navFromContext(uiContext({ create: false }), state.pathname)} />);
    expect(screen.queryByText("Teaching")).toBeNull();
  });
});
