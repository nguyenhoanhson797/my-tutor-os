import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppShell } from "@/features/app-shell/AppShell";
import { railFromContext } from "@/features/app-shell/nav";
import { useShellChrome } from "@/features/app-shell/ShellChrome";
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
  TopBarNotifications: () => <span>bell</span>,
}));
vi.mock("@/features/app-shell/AvatarMenu", () => ({
  AvatarMenu: ({ name }: { name: string }) => <span>{`avatar ${name}`}</span>,
}));

const SEARCH = "Search courses, lessons, or topics";

function Probe() {
  const chrome = useShellChrome();
  if (!chrome) return <span>no chrome</span>;
  return (
    <div>
      <div data-testid="account">{chrome.account}</div>
      <button type="button" onClick={chrome.openMenu}>
        probe-open
      </button>
    </div>
  );
}

function shell(ownHeader?: boolean) {
  return (
    <AppShell
      userName="Ada"
      rail={railFromContext(uiContext(), "/create/courses/c1/builder")}
      onSignOut={vi.fn()}
      ownHeader={ownHeader}
    >
      <Probe />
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
  it("keeps the global top bar by default", () => {
    render(shell());
    expect(screen.getAllByLabelText(SEARCH).length).toBeGreaterThan(0);
    expect(within(screen.getByRole("banner")).getByText("avatar Ada")).toBeInTheDocument();
  });

  it("skips the top bar when the studio owns the header, and hands over the account cluster", () => {
    render(shell(true));
    expect(screen.queryAllByLabelText(SEARCH)).toHaveLength(0);
    expect(screen.queryByRole("banner")).toBeNull();
    const account = screen.getByTestId("account");
    expect(account).toHaveTextContent("bell");
    expect(account).toHaveTextContent("avatar Ada");
  });

  it("opens the rail drawer from the header", async () => {
    render(shell(true));
    expect(screen.getAllByRole("complementary", { name: "Product sidebar", hidden: true })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "probe-open" }));
    await waitFor(() =>
      expect(screen.getAllByRole("complementary", { name: "Product sidebar", hidden: true })).toHaveLength(2),
    );
  });
});
