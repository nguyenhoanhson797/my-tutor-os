import { cleanup, render, screen } from "@testing-library/react";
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

afterEach(cleanup);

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