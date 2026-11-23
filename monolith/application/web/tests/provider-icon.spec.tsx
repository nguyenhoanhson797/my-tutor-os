import { readFileSync } from "node:fs";
import path from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ProviderIcon from "@/features/settings/components/ProviderIcon";

// jsdom does not evaluate CSS, so the swap rules are checked as text in the stylesheet.
const globalsCss = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8");

describe("ProviderIcon colour-mode swap", () => {
  it("hides the light mark in dark mode and shows the dark file there (darkFile)", () => {
    const { container } = render(<ProviderIcon provider="edenai" />);
    const imgs = Array.from(container.querySelectorAll("img"));
    expect(imgs.map((img) => img.getAttribute("src"))).toEqual([
      "/provider-icons/edenai.png",
      "/provider-icons/edenai-dark.png",
    ]);
    expect(imgs[0]!.classList.contains("dt-provider-mark--hide-in-dark")).toBe(true);
    expect(imgs[1]!.classList.contains("dt-provider-mark--show-in-dark")).toBe(true);
    expect(imgs[1]!.classList.contains("hidden")).toBe(false);
  });

  it("inverts a mono mark in dark mode (mono, no darkFile)", () => {
    const { container } = render(<ProviderIcon provider="ollama" />);
    const imgs = Array.from(container.querySelectorAll("img"));
    expect(imgs).toHaveLength(1);
    expect(imgs[0]!.classList.contains("dt-provider-mark--invert-in-dark")).toBe(true);
  });

  it("applies no swap class to a plain colour mark", () => {
    const { container } = render(<ProviderIcon provider="deepseek" />);
    const imgs = Array.from(container.querySelectorAll("img"));
    expect(imgs).toHaveLength(1);
    expect(imgs[0]!.className).not.toMatch(/dt-provider-mark--/);
  });

  it("uses no dark: utility class on any rendered mark", () => {
    for (const provider of ["edenai", "ollama", "deepseek"]) {
      const { container, unmount } = render(<ProviderIcon provider={provider} />);
      for (const img of Array.from(container.querySelectorAll("img"))) {
        expect(img.className).not.toMatch(/(^|\s)dark:/);
      }
      unmount();
    }
  });

  it("keys every swap rule on [data-mode=\"dark\"] in app/globals.css", () => {
    expect(globalsCss).toMatch(
      /\[data-mode="dark"\] \.dt-provider-mark--hide-in-dark\s*\{\s*display:\s*none;/,
    );
    expect(globalsCss).toMatch(
      /\.dt-provider-mark--show-in-dark\s*\{\s*display:\s*none;/,
    );
    expect(globalsCss).toMatch(
      /\[data-mode="dark"\] \.dt-provider-mark--show-in-dark\s*\{\s*display:\s*block;/,
    );
    expect(globalsCss).toMatch(
      /\[data-mode="dark"\] \.dt-provider-mark--invert-in-dark\s*\{\s*filter:\s*invert\(100%\);/,
    );
  });
});
