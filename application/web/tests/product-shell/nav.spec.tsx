import { describe, expect, it } from "vitest";
import {
  activeModeKey,
  anonymousRail,
  isPublicDiscoverPath,
  isNavActive,
  railFromContext,
} from "@/features/app-shell/nav";
import { uiContext } from "@/tests/ui-context/fixtures";

describe("railFromContext — the compiled rail grammar", () => {
  it("renders the modes the server compiled, then the active mode's sections", () => {
    const rail = railFromContext(uiContext(), "/learn/today");
    expect(rail.modes.map(mode => [mode.label, mode.href])).toEqual([
      ["Learn", "/learn/today"],
      ["Create", "/create"],
      ["Discover", "/discover"],
    ]);
    // The mode's landing (Today) renders as the mode row, never twice. Paths and
    // Planner are reached from quick actions, not the rail (Task 3).
    expect(rail.sections.map(section => [section.label, section.href])).toEqual([
      ["My Courses", "/learn/courses"],
      ["Progress", "/learn/progress"],
    ]);
    expect(rail.activeModeKey).toBe("learn");
    expect(rail.canCreate).toBe(true);
  });

  it("gives a creator the Create mode and its second slot onward", () => {
    const rail = railFromContext(uiContext(), "/create");
    expect(rail.modes.map(mode => mode.label)).toEqual(["Learn", "Create", "Discover"]);
    expect(rail.sections.map(section => section.href)).toEqual(["/create/paths"]);
    expect(rail.activeModeKey).toBe("create");
  });

  it("never renders a mode the server did not compile", () => {
    const rail = railFromContext(uiContext({ create: false, operate: false }), "/learn/today");
    expect(rail.modes.map(mode => mode.label)).toEqual(["Learn", "Discover"]);
    expect(rail.canCreate).toBe(false);
  });

  it("shows the Operate mode only to an operator", () => {
    const rail = railFromContext(uiContext({ operate: true }), "/operator");
    expect(rail.modes.map(mode => [mode.label, mode.href])).toContainEqual(["Operate", "/operator"]);
    expect(rail.activeModeKey).toBe("operate");
    expect(rail.sections).toEqual([]);
  });

  it("never renders a Companion row, even when the agent is available", () => {
    const rail = railFromContext(uiContext({ agentAvailable: true }), "/learn/today");
    expect(rail.sections.map(section => section.href)).not.toContain("/companion");
    expect(rail.modes.map(mode => mode.href)).not.toContain("/companion");
  });

  it("adds the Organization slot only for a managing org tenant", () => {
    const rail = railFromContext(
      uiContext({ tenantKind: "organization", orgManage: true, role: "owner" }),
      "/learn/today",
    );
    expect(rail.sections.map(section => section.href)).toContain("/organizations");
    expect(rail.workspaces).toEqual([
      { tenantId: "tenant-1", name: "Northwind", kind: "organization", active: true },
    ]);
  });

  it("carries the memberships as workspace rows with the active one marked", () => {
    const context = uiContext();
    context.memberships = [
      { tenant_id: "tenant-1", name: "Personal", kind: "personal", role: "owner" },
      { tenant_id: "tenant-2", name: "Northwind", kind: "organization", role: "learner" },
    ];
    const rail = railFromContext(context, "/learn/today");
    expect(rail.workspaces.map(workspace => [workspace.name, workspace.active])).toEqual([
      ["Personal", true],
      ["Northwind", false],
    ]);
  });
});

describe("activeModeKey — navigation state, not capability derivation", () => {
  const modes = uiContext({ operate: true }).modes;
  it.each([
    ["/learn/today", "learn"],
    ["/learn/courses/e1/lessons/l1", "learn"],
    ["/learn/planner", "learn"],
    ["/learn/paths", "learn"],
    ["/create/courses/c1/builder", "create"],
    ["/discover", "discover"],
    ["/courses/listing-1", "discover"],
    ["/creators/u1", "discover"],
    ["/search?q=x", "discover"],
    ["/operator", "operate"],
  ])("maps %s to %s", (pathname, expected) => {
    expect(activeModeKey(pathname, modes)).toBe(expected);
  });

  it("keeps the first compiled mode for cross-mode surfaces like settings", () => {
    expect(activeModeKey("/settings/profile", modes)).toBe("learn");
  });

  it("keeps Learn active on planner and paths even when they are not rail sections", () => {
    // Learn is always compiled first, so the fallback hides this gap; a
    // reordered mode list makes the Learn route prefixes the only match.
    const reordered = [...modes].reverse();
    expect(reordered[0].key).toBe("operate");
    expect(activeModeKey("/learn/planner", reordered)).toBe("learn");
    expect(activeModeKey("/learn/paths", reordered)).toBe("learn");
  });
});

describe("anonymousRail — the signed-out rail is public and nothing more", () => {
  it("offers Discover only, with no workspace rows and no create capability", () => {
    const rail = anonymousRail();
    expect(rail.modes).toEqual([{ key: "mode:discover", href: "/discover", label: "Discover", kind: "mode" }]);
    expect(rail.sections).toEqual([]);
    expect(rail.workspaces).toEqual([]);
    expect(rail.canCreate).toBe(false);
  });
});

describe("isPublicDiscoverPath", () => {
  it.each([
    ["/discover", true],
    ["/courses/listing-1", true],
    ["/paths/listing-1", true],
    ["/search", true],
    ["/learn/today", false],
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
