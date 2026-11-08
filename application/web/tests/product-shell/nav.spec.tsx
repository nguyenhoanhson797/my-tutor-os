import { describe, expect, it } from "vitest";
import {
  activeLinkKey,
  activeTabFor,
  anonymousNav,
  isNavActive,
  isPublicDiscoverPath,
  navFromContext,
} from "@/features/app-shell/nav";
import { uiContext } from "@/tests/ui-context/fixtures";

const pairs = (links: { label: string; href: string }[]) => links.map(link => [link.label, link.href]);

describe("navFromContext — the compiled shell nav", () => {
  it("gives Learn and Marketplace as tabs, and Learn's sections in order", () => {
    const nav = navFromContext(uiContext(), "/learn/today");
    expect(nav.tabs).toEqual([
      { key: "learn", href: "/learn/today" },
      { key: "marketplace", href: "/discover" },
    ]);
    expect(pairs(nav.learn)).toEqual([
      ["Today", "/learn/today"],
      ["My Courses", "/learn/courses"],
      ["Paths", "/learn/paths"],
      ["Progress", "/learn/progress"],
    ]);
    expect(nav.activeTab).toBe("learn");
    expect(nav.anonymous).toBe(false);
  });

  it("puts the compiled Create sections in the Teaching group", () => {
    const nav = navFromContext(uiContext(), "/create");
    expect(pairs(nav.teaching)).toEqual([
      ["Studio", "/create"],
      ["Paths", "/create/paths"],
    ]);
    expect(nav.activeTab).toBe("learn");
  });

  it("never renders a Teaching group the server did not compile", () => {
    const nav = navFromContext(uiContext({ create: false, operate: false }), "/learn/today");
    expect(nav.teaching).toEqual([]);
    expect(nav.operate).toBeNull();
  });

  it("carries the operator entry only for an operator", () => {
    const nav = navFromContext(uiContext({ operate: true }), "/operator");
    expect(nav.operate).toMatchObject({ label: "Queue", href: "/operator" });
    expect(nav.activeTab).toBe("account");
    // Operate is not a top-level tab.
    expect(nav.tabs.map(tab => tab.key)).toEqual(["learn", "marketplace"]);
  });

  it("never renders a Companion row, even when the agent is available", () => {
    const nav = navFromContext(uiContext({ agentAvailable: true }), "/learn/today");
    const hrefs = [...nav.tabs, ...nav.learn, ...nav.teaching].map(link => link.href);
    expect(hrefs).not.toContain("/companion");
  });

  it("adds the Organization slot only for a managing org tenant", () => {
    const nav = navFromContext(
      uiContext({ tenantKind: "organization", orgManage: true, role: "owner" }),
      "/learn/today",
    );
    expect(nav.learn.map(link => link.href)).toContain("/organizations");
    expect(nav.workspaces).toEqual([
      { tenantId: "tenant-1", name: "Northwind", kind: "organization", active: true },
    ]);
  });

  it("carries the memberships as workspaces with the active one marked", () => {
    const context = uiContext();
    context.memberships = [
      { tenant_id: "tenant-1", name: "Personal", kind: "personal", role: "owner" },
      { tenant_id: "tenant-2", name: "Northwind", kind: "organization", role: "learner" },
    ];
    const nav = navFromContext(context, "/learn/today");
    expect(nav.workspaces.map(workspace => [workspace.name, workspace.active])).toEqual([
      ["Personal", true],
      ["Northwind", false],
    ]);
  });
});

describe("activeTabFor — navigation state, not capability derivation", () => {
  it.each([
    ["/learn/today", "learn"],
    ["/learn/courses/e1/lessons/l1", "learn"],
    ["/learn/planner", "learn"],
    ["/learn/paths", "learn"],
    ["/create", "learn"],
    ["/create/paths", "learn"],
    ["/create/courses/c1/builder", "learn"],
    ["/discover", "marketplace"],
    ["/courses/listing-1", "marketplace"],
    ["/paths/listing-1", "marketplace"],
    ["/creators/u1", "marketplace"],
    ["/search?q=x", "marketplace"],
    ["/settings/profile", "account"],
    ["/account", "account"],
    ["/notifications", "account"],
    ["/workspaces", "account"],
    ["/operator", "account"],
    ["/platform-admin", "account"],
    [null, "learn"],
  ])("maps %s to %s", (pathname, expected) => {
    expect(activeTabFor(pathname)).toBe(expected);
  });
});

describe("anonymousNav — the signed-out nav is public and nothing more", () => {
  it("offers the Marketplace only, with no workspaces and no teaching", () => {
    const nav = anonymousNav();
    expect(nav.tabs).toEqual([{ key: "marketplace", href: "/discover" }]);
    expect(nav.learn).toEqual([]);
    expect(nav.teaching).toEqual([]);
    expect(nav.workspaces).toEqual([]);
    expect(nav.anonymous).toBe(true);
  });
});

describe("isPublicDiscoverPath", () => {
  it.each([
    ["/discover", true],
    ["/courses/listing-1", true],
    ["/paths/listing-1", true],
    ["/search", true],
    ["/learn/today", false],
    ["/learn/paths", false],
    ["/", false],
    [null, false],
  ])("%s → %s", (pathname, expected) => {
    expect(isPublicDiscoverPath(pathname)).toBe(expected);
  });
});

describe("isNavActive", () => {
  it("matches the exact href and its subtree", () => {
    expect(isNavActive("/learn/courses", "/learn/courses")).toBe(true);
    expect(isNavActive("/learn/courses/e1", "/learn/courses")).toBe(true);
    expect(isNavActive("/learn/today", "/learn/courses")).toBe(false);
  });
});

describe("activeLinkKey — the longest matching link marks the page", () => {
  const nav = navFromContext(uiContext(), "/create/paths");
  const links = [...nav.learn, ...nav.teaching];

  it("marks authored Paths, not Studio, on /create/paths", () => {
    expect(activeLinkKey("/create/paths", links)).toBe("create:paths");
  });

  it("marks Studio on a course studio route", () => {
    expect(activeLinkKey("/create/courses/c1/builder", links)).toBe("create:studio");
  });

  it("marks My Courses on a lesson", () => {
    expect(activeLinkKey("/learn/courses/e1/lessons/l1", links)).toBe("learn:courses");
  });

  it("marks nothing on a page the nav does not list", () => {
    expect(activeLinkKey("/learn/planner", links)).toBeNull();
  });
});
