import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppShell } from "@/features/app-shell/AppShell";
import { activeTabFor, navFromContext } from "@/features/app-shell/nav";
import { isLessonPlayerRoute, isStudioCourseRoute } from "@/features/platform/shell/routes";
import { uiContext } from "@/tests/ui-context/fixtures";

vi.mock("next/navigation", () => ({
  usePathname: () => "/create/courses/c1/builder",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
vi.mock("@/features/learner-home/notifications/TopBarNotifications", () => ({
  useNotifications: () => ({
    items: [],
    count: 0,
    loading: false,
    busy: false,
    error: null,
    refresh: () => undefined,
    markAll: () => undefined,
  }),
}));

function shell(ownHeader?: boolean) {
  return (
    <AppShell
      userName="Ada"
      nav={navFromContext(uiContext(), "/create/courses/c1/builder")}
      onSignOut={vi.fn()}
      ownHeader={ownHeader}
    >
      <p>Studio body</p>
    </AppShell>
  );
}

describe("isStudioCourseRoute", () => {
  it.each([
    ["/create/courses/c1/builder", true],
    ["/create/courses/c1", true],
    ["/create", false],
    ["/create/courses", false],
    ["/create/paths/p1", false],
    ["/discover", false],
    [null, false],
  ])("%s -> %s", (pathname, expected) => {
    expect(isStudioCourseRoute(pathname)).toBe(expected);
  });
});

describe("isLessonPlayerRoute", () => {
  it.each([
    ["/learn/courses/e1/lessons/l1", true],
    ["/learn/courses/e1/lessons/l1/", true],
    ["/learn/courses/e1/lessons", false],
    ["/learn/courses/e1", false],
    ["/learn/today", false],
    ["/create/courses/c1/builder", false],
    [null, false],
  ])("%s -> %s", (pathname, expected) => {
    expect(isLessonPlayerRoute(pathname)).toBe(expected);
  });
});

describe("AppShell header ownership", () => {
  it("shows the top bar and Learn's section chrome by default", () => {
    render(shell());
    expect(screen.getByRole("banner")).toBeInTheDocument();
    // The icon rail and the touch section row share the section label.
    expect(screen.getAllByRole("navigation", { name: "Section navigation" }).length).toBeGreaterThan(0);
  });

  it("keeps the top bar but drops the section chrome when the studio draws its own course header", () => {
    render(shell(true));
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Section navigation" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Product navigation" })).toBeNull();
  });

  it("marks Learn on a studio route, because authoring is part of Learn", () => {
    expect(activeTabFor("/create/courses/c1/builder")).toBe("learn");
  });
});
