import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BrandLogo, EmptyState } from "@/shared/ui";

const mode = vi.hoisted(() => ({ resolved: "light" as "light" | "dark" }));
vi.mock("@/shared/design/ThemeProvider", () => ({
  useTheme: () => ({ theme: { colorScheme: "light" }, resolvedMode: mode.resolved }),
}));

describe("BrandLogo", () => {
  it("serves the color artwork in light mode, named for assistive tech", () => {
    mode.resolved = "light";
    render(<BrandLogo variant="full" height={40} />);
    const logo = screen.getByRole("img", { name: "MyTutorOS" });
    expect(logo).toHaveAttribute("src", "/brand/color-full.svg");
    expect(logo).toHaveAttribute("height", "40");
    expect(logo).toHaveAttribute("width", "165");
  });

  it("switches to the white-wordmark artwork in dark mode, even for a light-scheme theme", () => {
    mode.resolved = "dark";
    render(<BrandLogo variant="word" height={20} />);
    expect(screen.getByRole("img", { name: "MyTutorOS" })).toHaveAttribute("src", "/brand/dark-word.svg");
  });

  it("hides a decorative logo from assistive tech", () => {
    mode.resolved = "light";
    const { container } = render(<BrandLogo variant="symbol" decorative />);
    const logo = container.querySelector("img");
    expect(logo).toHaveAttribute("src", "/brand/color-logo.svg");
    expect(logo).toHaveAttribute("alt", "");
    expect(logo).toHaveAttribute("aria-hidden", "true");
  });

  it("lets an empty state show the symbol instead of an icon", () => {
    mode.resolved = "light";
    const { container } = render(<EmptyState brand title="Nothing yet" icon={<span>icon</span>} />);
    expect(container.querySelector("img")).toHaveAttribute("src", "/brand/color-logo.svg");
    expect(screen.queryByText("icon")).toBeNull();
  });
});
