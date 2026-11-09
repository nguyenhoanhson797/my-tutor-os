import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppShell } from "@/features/app-shell/AppShell";
import { navFromContext } from "@/features/app-shell/nav";
import { isStudioCourseRoute } from "@/features/platform/shell/routes";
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

describe("AppShell header ownership", () => {
  it("shows the top bar and Learn's section row by default", () => {
    render(shell());
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Section navigation" })).toBeInTheDocument();
  });

  it("keeps the top bar but drops the section row when the studio draws its own course header", () => {
    render(shell(true));
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Product navigation" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Section navigation" })).toBeNull();
  });

  it("marks Learn on a studio route, because authoring is part of Learn", () => {
    render(shell(true));
    const nav = screen.getByRole("navigation", { name: "Product navigation" });
    expect(nav.querySelector('a[aria-current="page"]')).toHaveTextContent("Learn");
  });
});
