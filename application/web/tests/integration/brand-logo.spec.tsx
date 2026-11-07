import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BrandLogo, EmptyState } from "@/shared/ui";

const theme = vi.hoisted(() => ({ colorScheme: "light" as "light" | "dark" }));
vi.mock("@/shared/design", () => ({
  useTheme: () => ({ theme: { colorScheme: theme.colorScheme } }),
}));

describe("BrandLogo", () => {
  it("serves the color artwork on light themes, named for assistive tech", () => {
    theme.colorScheme = "light";
    render(<BrandLogo variant="full" height={40} />);
    const logo = screen.getByRole("img", { name: "MyTutorOS" });
    expect(logo).toHaveAttribute("src", "/brand/color-full.svg");
    expect(logo).toHaveAttribute("height", "40");
    expect(logo).toHaveAttribute("width", "165");
  });

  it("switches to the white-wordmark artwork on dark themes", () => {
    theme.colorScheme = "dark";
    render(<BrandLogo variant="word" height={20} />);
    expect(screen.getByRole("img", { name: "MyTutorOS" })).toHaveAttribute("src", "/brand/dark-word.svg");
  });

  it("hides a decorative logo from assistive tech", () => {
    theme.colorScheme = "light";
    const { container } = render(<BrandLogo variant="symbol" decorative />);
    const logo = container.querySelector("img");
    expect(logo).toHaveAttribute("src", "/brand/color-logo.svg");
    expect(logo).toHaveAttribute("alt", "");
    expect(logo).toHaveAttribute("aria-hidden", "true");
  });

  it("lets an empty state show the symbol instead of an icon", () => {
    theme.colorScheme = "light";
    const { container } = render(<EmptyState brand title="Nothing yet" icon={<span>icon</span>} />);
    expect(container.querySelector("img")).toHaveAttribute("src", "/brand/color-logo.svg");
    expect(screen.queryByText("icon")).toBeNull();
  });
});
