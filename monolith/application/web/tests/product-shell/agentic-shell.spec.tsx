import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "@/features/app-shell/AppShell";
import { TopNav } from "@/features/app-shell/TopNav";
import { anonymousNav, navFromContext } from "@/features/app-shell/nav";
import { uiContext } from "@/tests/ui-context/fixtures";

vi.mock("next/navigation", () => ({
  usePathname: () => "/learn/today",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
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

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

// The failure this pins: a second experience creeping back in — a switch in
// the top bar, destination pills beside the rail, or a shell that unmounts the
// page when the chrome changes.
describe("the one agentic shell", () => {
  const nav = navFromContext(uiContext(), "/learn/today");

  it("has no experience switch and no destination pills for a signed-in learner", () => {
    render(<TopNav nav={nav} userName="Ada" onSignOut={() => undefined} />);
    expect(screen.queryByRole("radiogroup", { name: "Experience" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Product navigation" })).toBeNull();
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
  });

  it("keeps the Marketplace pill and sign-in actions for an anonymous visitor", () => {
    render(<TopNav nav={anonymousNav()} userName="" onSignOut={() => undefined} />);
    const pills = screen.getByRole("navigation", { name: "Product navigation" });
    expect(pills).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });

  it("renders the icon rail and the touch section row without unmounting the page", () => {
    const { rerender } = render(
      <AppShell nav={nav} userName="Ada" onSignOut={() => undefined}>
        <p>page body</p>
      </AppShell>,
    );
    // The icon rail and the touch row share the section label; both stay compiled.
    expect(screen.getAllByRole("navigation", { name: "Section navigation" }).length).toBeGreaterThan(0);
    expect(screen.getByText("page body")).toBeInTheDocument();
    rerender(
      <AppShell nav={nav} userName="Ada" onSignOut={() => undefined}>
        <p>page body</p>
      </AppShell>,
    );
    expect(screen.getByText("page body")).toBeInTheDocument();
  });

  // The failure this pins: a rail that can only ever show icons. The labels are
  // available on demand, and the learner's choice survives the next visit.
  it("expands the section rail to icon + text and remembers the choice", () => {
    render(
      <AppShell nav={nav} userName="Ada" onSignOut={() => undefined}>
        <p>page body</p>
      </AppShell>,
    );
    const rail = screen.getAllByRole("navigation", { name: "Section navigation" })[0]!;
    const courses = within(rail).getByRole("link", { name: "My Courses" });
    expect(courses).not.toHaveTextContent("My Courses");

    fireEvent.click(within(rail).getByRole("button", { name: "Expand navigation" }));
    const toggle = within(rail).getByRole("button", { name: "Collapse navigation" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(courses).toHaveTextContent("My Courses");
    expect(window.localStorage.getItem("mytutoros.rail-expanded")).toBe("true");

    fireEvent.click(toggle);
    expect(courses).not.toHaveTextContent("My Courses");
    expect(window.localStorage.getItem("mytutoros.rail-expanded")).toBe("false");
  });

  it("starts expanded when the last visit expanded the rail", () => {
    window.localStorage.setItem("mytutoros.rail-expanded", "true");
    render(
      <AppShell nav={nav} userName="Ada" onSignOut={() => undefined}>
        <p>page body</p>
      </AppShell>,
    );
    const rail = screen.getAllByRole("navigation", { name: "Section navigation" })[0]!;
    expect(within(rail).getByRole("link", { name: "My Courses" })).toHaveTextContent(
      "My Courses",
    );
    expect(within(rail).getByRole("button", { name: "Collapse navigation" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("drops the section chrome when the page draws its own header", () => {
    render(
      <AppShell nav={nav} userName="Ada" onSignOut={() => undefined} ownHeader>
        <p>studio body</p>
      </AppShell>,
    );
    expect(screen.queryByRole("navigation", { name: "Section navigation" })).toBeNull();
    expect(screen.getByText("studio body")).toBeInTheDocument();
  });
});