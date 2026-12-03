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
      ["My tutor", "/learn/today"],
      ["My Courses", "/learn/courses"],
      ["My Paths", "/learn/paths"],
      ["Progress", "/learn/progress"],
    ]);
    expect(nav.activeTab).toBe("learn");
    expect(nav.anonymous).toBe(false);
  });

  it("turns authoring on only when the server compiled the Create mode", () => {
    const nav = navFromContext(uiContext(), "/create");
    expect(nav.canAuthor).toBe(true);
    // Authoring is an edit mode inside My Courses and My Paths, never a menu of its own.
    expect(nav.learn.map(link => link.href)).not.toContain("/create");
    expect(nav.learn.map(link => link.href)).not.toContain("/create/paths");
    expect(nav.activeTab).toBe("learn");
  });

  it("never offers authoring the server did not compile", () => {
    const nav = navFromContext(uiContext({ create: false, operate: false }), "/learn/today");
    expect(nav.canAuthor).toBe(false);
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
    const hrefs = [...nav.tabs, ...nav.learn].map(link => link.href);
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
    ["/organizations", "learn"],
    ["/course-packages", "account"],
    ["/operator", "account"],
    ["/platform-admin", "account"],
    [null, "learn"],
  ])("maps %s to %s", (pathname, expected) => {
    expect(activeTabFor(pathname)).toBe(expected);
  });
});

describe("anonymousNav — the signed-out nav is public and nothing more", () => {
  it("offers the Marketplace only, with no workspaces and no authoring", () => {
    const nav = anonymousNav();
    expect(nav.tabs).toEqual([{ key: "marketplace", href: "/discover" }]);
    expect(nav.learn).toEqual([]);
    expect(nav.canAuthor).toBe(false);
    expect(nav.workspaces).toEqual([]);
    expect(nav.anonymous).toBe(true);
  });
});

describe("isPublicDiscoverPath", () => {
  it.each([
    ["/discover", true],
    ["/courses/listing-1", true],
    ["/paths/listing-1", true],
    ["/collections/math-starters", true],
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
  const links = nav.learn;

  it("marks My Paths on the path editor, its edit mode", () => {
    expect(activeLinkKey("/create/paths", links)).toBe("learn:paths");
    expect(activeLinkKey("/create/paths/p1", links)).toBe("learn:paths");
  });

  it("marks My Courses on a course editor route, its edit mode", () => {
    expect(activeLinkKey("/create/courses/c1/builder", links)).toBe("learn:courses");
  });

  it("keeps the menu on Organization, a compiled Learn section", () => {
    const org = navFromContext(
      uiContext({ tenantKind: "organization", orgManage: true, role: "owner" }),
      "/organizations",
    );
    expect(org.activeTab).toBe("learn");
    expect(activeLinkKey("/organizations", org.learn)).toBe("learn:organization");
  });

  it("marks My Courses on a lesson", () => {
    expect(activeLinkKey("/learn/courses/e1/lessons/l1", links)).toBe("learn:courses");
  });

  it("marks Today on the planner, goals and plans pages", () => {
    expect(activeLinkKey("/learn/planner", links)).toBe("learn:today");
    expect(activeLinkKey("/goals", links)).toBe("learn:today");
    expect(activeLinkKey("/plans/p1", links)).toBe("learn:today");
  });

  it("marks nothing on a page the nav does not list", () => {
    expect(activeLinkKey("/learn/unknown", links)).toBeNull();
  });
});
