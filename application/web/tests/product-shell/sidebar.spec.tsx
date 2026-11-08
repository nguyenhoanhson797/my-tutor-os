import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "@/features/app-shell/Sidebar";
import { anonymousRail, railFromContext } from "@/features/app-shell/nav";
import { uiContext } from "@/tests/ui-context/fixtures";

vi.mock("next/navigation", () => ({
  usePathname: () => "/learn/courses",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

function renderSidebar(ui: React.ReactElement) {
  return render(ui);
}

describe("Sidebar — the compiled rail", () => {
  it("renders modes then the active mode's sections, marking the active section", () => {
    renderSidebar(<Sidebar rail={railFromContext(uiContext(), "/learn/courses")} />);
    const nav = screen.getByRole("navigation", { name: "Product navigation" });
    const rows = within(nav).getAllByRole("link").map(link => [link.textContent, link.getAttribute("href")]);
    expect(rows).toEqual([
      ["Learn", "/learn/today"],
      ["Create", "/create"],
      ["Discover", "/discover"],
      ["My Courses", "/learn/courses"],
      ["Progress", "/learn/progress"],
    ]);
    expect(within(nav).getByRole("link", { name: "My Courses" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Learn" })).not.toHaveAttribute("aria-current");
  });

  it("shows the workspace group with the active tenant marked", () => {
    const context = uiContext();
    context.memberships = [
      { tenant_id: "tenant-1", name: "Personal", kind: "personal", role: "owner" },
      { tenant_id: "tenant-2", name: "Northwind", kind: "organization", role: "learner" },
    ];
    renderSidebar(<Sidebar rail={railFromContext(context, "/learn/courses")} />);
    const group = screen.getByText("Workspace").parentElement!;
    const rows = within(group).getAllByRole("button").map(button => button.textContent);
    expect(rows).toEqual(["Personal", "Northwind"]);
    expect(within(group).getByRole("button", { name: "Personal" })).toHaveAttribute("aria-current", "true");
  });

  it("offers the create-course promo only to a compiled creator", () => {
    const { rerender } = renderSidebar(<Sidebar rail={railFromContext(uiContext(), "/learn/courses")} />);
    expect(screen.getByText("Build your future")).toBeInTheDocument();
    rerender(<Sidebar rail={railFromContext(uiContext({ create: false }), "/learn/courses")} />);
    expect(screen.queryByText("Build your future")).toBeNull();
  });

  it("brands the rail with the MyTutorOS SVG logo, named by the link", () => {
    const { container } = renderSidebar(
      <Sidebar rail={railFromContext(uiContext(), "/learn/courses")} />,
    );
    const logo = container.querySelector("img");
    expect(logo).toHaveAttribute("src", "/brand/color-full.svg");
    expect(logo).toHaveAttribute("alt", "");
    expect(screen.getByRole("link", { name: "MyTutorOS" })).toHaveAttribute("href", "/learn/today");
  });

  it("marks the active row as a purple pill", () => {
    renderSidebar(<Sidebar rail={railFromContext(uiContext(), "/learn/courses")} />);
    const nav = screen.getByRole("navigation", { name: "Product navigation" });
    const active = within(nav).getByRole("link", { name: "My Courses" });
    expect(active.className).toContain("bg-primary");
    expect(active.className).toContain("text-primary-foreground");
    expect(within(nav).getByRole("link", { name: "Learn" }).className).not.toContain("bg-primary");
  });

  it("draws the active row's filled edge (theme-owned, inset so no theme's layout moves)", () => {
    renderSidebar(<Sidebar rail={railFromContext(uiContext(), "/learn/courses")} />);
    const nav = screen.getByRole("navigation", { name: "Product navigation" });
    const active = within(nav).getByRole("link", { name: "My Courses" });
    expect(active).toHaveClass("ring-2", "ring-inset", "ring-control-filled");
    expect(within(nav).getByRole("link", { name: "Learn" })).not.toHaveClass("ring-control-filled");
  });

  it("uses the lavender rail surface", () => {
    renderSidebar(<Sidebar rail={railFromContext(uiContext(), "/learn/courses")} />);
    expect(screen.getByRole("complementary", { name: "Product sidebar" }).className).toContain(
      "bg-brand-soft",
    );
  });

  it("renders the anonymous rail with no account chrome and no promo", () => {
    renderSidebar(<Sidebar rail={anonymousRail()} />);
    const nav = screen.getByRole("navigation", { name: "Product navigation" });
    expect(within(nav).getAllByRole("link").map(link => link.textContent)).toEqual(["Discover"]);
    // Sign-in actions live in the top bar; the rail carries no duplicate.
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.queryByText("Build your future")).toBeNull();
  });
});
