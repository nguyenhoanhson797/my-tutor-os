import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MessageCircle } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hasSubNav, SubNav } from "@/features/app-shell/SubNav";
import { TopNav } from "@/features/app-shell/TopNav";
import { anonymousNav, navFromContext, type ShellNav } from "@/features/app-shell/nav";
import { sectionIcon } from "@/features/app-shell/navIcons";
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

describe("TopNav — brand, search, Account", () => {
  it("keeps the signed-in bar to brand, search and Account: destinations live in the rail", () => {
    renderTopNav(navFromContext(uiContext(), "/learn/courses"));
    expect(screen.queryByRole("navigation", { name: "Product navigation" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Experience" })).toBeNull();
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
  });

  it("marks the visitor's Marketplace destination as a filled pill with the theme's edge", () => {
    renderTopNav(anonymousNav(), { userName: "" });
    const market = screen.getByRole("link", { name: "Marketplace" });
    expect(market).toHaveAttribute("aria-current", "page");
    expect(market).toHaveClass("bg-primary", "text-primary-foreground", "ring-2", "ring-inset", "ring-control-filled");
  });

  it("takes its pill shape, height and padding from theme tokens, not fixed values", () => {
    renderTopNav(anonymousNav(), { userName: "" });
    const market = screen.getByRole("link", { name: "Marketplace" });
    expect(market).toHaveClass("rounded-nav", "h-control");
    expect(market.className).not.toMatch(/\bh-\d|\brounded-(full|lg|xl|md)\b/);
  });

  it("brands the bar with the MyTutorOS logo, named by the link", () => {
    const { container } = renderTopNav(navFromContext(uiContext(), "/learn/courses"));
    expect(screen.getByRole("link", { name: "MyTutorOS" })).toHaveAttribute("href", "/learn/today");
    expect(container.querySelector('img[src="/brand/color-full.svg"]')).not.toBeNull();
  });

  it("highlights Account on an account route", () => {
    renderTopNav(navFromContext(uiContext(), "/settings/profile"));
    expect(screen.getByRole("button", { name: "Account" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("navigation", { name: "Product navigation" })).toBeNull();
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
    const input = screen.getByRole("searchbox", { name: "Search the marketplace" });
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

  function withLargeScreen(platform: string, run: () => void) {
    const original = window.matchMedia;
    const originalPlatform = Object.getOwnPropertyDescriptor(window.navigator, "platform");
    Object.defineProperty(window.navigator, "platform", { configurable: true, value: platform });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: query === "(min-width: 1024px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(() => false),
      })),
    });
    try {
      run();
    } finally {
      Object.defineProperty(window, "matchMedia", { configurable: true, value: original });
      if (originalPlatform) Object.defineProperty(window.navigator, "platform", originalPlatform);
      else Reflect.deleteProperty(window.navigator, "platform");
    }
  }

  it("keeps a persistent field with the shortcut hint on large screens", () => {
    withLargeScreen("Win32", () => {
      renderTopNav(navFromContext(uiContext(), "/learn/courses"));
      expect(screen.getByRole("searchbox", { name: "Search the marketplace" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
    });
  });

  // The failure this pins: a Windows or Linux learner told to press a Mac-only key.
  it("shows Ctrl K off Apple platforms and ⌘K on them", () => {
    withLargeScreen("Win32", () => {
      renderTopNav(navFromContext(uiContext(), "/learn/courses"));
      expect(screen.getByText("Ctrl K")).toBeInTheDocument();
      expect(screen.queryByText("⌘K")).toBeNull();
    });
    cleanup();
    withLargeScreen("MacIntel", () => {
      renderTopNav(navFromContext(uiContext(), "/learn/courses"));
      expect(screen.getByText("⌘K")).toBeInTheDocument();
      expect(screen.queryByText("Ctrl K")).toBeNull();
    });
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

describe("SubNav — Learn's section menu", () => {
  it("lists Learn's sections then Marketplace, an icon on each, marking the current page", () => {
    state.pathname = "/learn/courses/e1/lessons/l1";
    const nav = navFromContext(uiContext(), state.pathname);
    render(<SubNav nav={nav} />);
    const menu = screen.getByRole("navigation", { name: "Section navigation" });
    const links = within(menu).getAllByRole("link");
    expect(links.map(link => link.textContent)).toEqual([
      "My tutor",
      "My Courses",
      "My Paths",
      "Progress",
      "Marketplace",
    ]);
    for (const link of links) {
      expect(link.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
    expect(within(menu).queryByText("Teaching")).toBeNull();
    expect(within(menu).getByRole("link", { name: "My Courses" })).toHaveAttribute("aria-current", "page");
  });

  it("marks My Paths on the path editor, which is its edit mode", () => {
    state.pathname = "/create/paths/p1";
    render(<SubNav nav={navFromContext(uiContext(), state.pathname)} />);
    const menu = screen.getByRole("navigation", { name: "Section navigation" });
    const current = within(menu).getAllByRole("link").filter(link => link.getAttribute("aria-current") === "page");
    expect(current.map(link => link.getAttribute("href"))).toEqual(["/learn/paths"]);
  });

  // The failure this pins: a second, width-specific nav (every link twice in the DOM) instead of one
  // element that is a left column from lg, a tab row on md and an icon-above-label row below.
  it("is one navigation for every width", () => {
    state.pathname = "/learn/today";
    render(<SubNav nav={navFromContext(uiContext(), state.pathname)} />);
    expect(screen.getAllByRole("navigation")).toHaveLength(1);
    expect(screen.getAllByRole("link")).toHaveLength(5);
    const menu = screen.getByRole("navigation", { name: "Section navigation" });
    expect(menu).toHaveClass("h-subnav-height-mobile", "md:h-subnav-height", "lg:flex-col", "lg:border-r");
    expect(menu.parentElement).toHaveClass("lg:w-sidebar-width");
    const link = within(menu).getByRole("link", { name: "My tutor" });
    expect(link).toHaveClass("flex-col", "md:flex-row", "lg:justify-start");
    // The label is always rendered, never hidden at a width.
    expect(within(link).getByText("My tutor")).not.toHaveClass("hidden", "sr-only");
  });

  // The failure this pins: below lg a signed-in learner off the Learn tab had no navigation at
  // all, and Marketplace was reachable only from the lg-only icon rail.
  it.each(["/discover", "/account", "/workspaces", "/learn/today"])(
    "is offered to a signed-in actor on %s",
    pathname => {
      expect(hasSubNav(navFromContext(uiContext(), pathname))).toBe(true);
    },
  );

  it("is never offered to a signed-out visitor", () => {
    expect(hasSubNav(anonymousNav())).toBe(false);
  });

  it("marks Marketplace on /discover and keeps Learn reachable", () => {
    state.pathname = "/discover";
    render(<SubNav nav={navFromContext(uiContext(), state.pathname)} />);
    const menu = screen.getByRole("navigation", { name: "Section navigation" });
    const marketplace = within(menu).getByRole("link", { name: "Marketplace" });
    expect(marketplace).toHaveAttribute("href", "/discover");
    expect(marketplace).toHaveAttribute("aria-current", "page");
    expect(within(menu).getByRole("link", { name: "My tutor" })).not.toHaveAttribute("aria-current");
  });

  it("marks nothing current on an Account page but still lists both destinations", () => {
    state.pathname = "/account";
    render(<SubNav nav={navFromContext(uiContext(), state.pathname)} />);
    const menu = screen.getByRole("navigation", { name: "Section navigation" });
    expect(within(menu).getByRole("link", { name: "My tutor" })).toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: "Marketplace" })).toBeInTheDocument();
    expect(within(menu).getAllByRole("link").filter(link => link.hasAttribute("aria-current"))).toHaveLength(0);
  });

  it("gives an unknown compiled section the generic icon, not a missing one", () => {
    // My tutor is a conversation, so it carries a chat glyph, not the calendar it used to.
    expect(sectionIcon("learn:today")).toBe(MessageCircle);
    expect(sectionIcon("learn:today")).not.toBe(sectionIcon("learn:never-heard-of"));
    expect(sectionIcon("learn:never-heard-of")).toBe(sectionIcon("learn:also-unknown"));
  });
});
