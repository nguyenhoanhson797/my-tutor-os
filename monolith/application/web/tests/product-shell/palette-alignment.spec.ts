import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The product shell must not carry a palette of its own: a second copy of the
// brand colours shadows the active theme and keeps old values alive after a
// rebrand. It inherits the generated tokens instead.
const css = readFileSync(
  path.resolve(__dirname, "../../features/platform/shell/theme.css"),
  "utf8",
);
const block = css.match(/\.mt-product\s*\{([^}]*)\}/)?.[1] ?? "";
const declared = Object.fromEntries(
  [...block.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim().toLowerCase()]),
);

describe("product shell inherits the design tokens", () => {
  it.each([
    "--primary",
    "--primary-foreground",
    "--card",
    "--background",
    "--border",
    "--muted",
    "--muted-foreground",
  ])("does not redeclare %s", name => {
    expect(declared).not.toHaveProperty(name);
  });

  it("declares no literal colours", () => {
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(block).not.toMatch(/rgba?\(/i);
  });

  it("takes text and page colours from the active theme", () => {
    expect(declared["color"]).toBe("var(--color-text)");
    expect(declared["background"]).toBe("var(--color-canvas)");
  });

  it("colours plain links with the brand text role, not the brand fill", () => {
    expect(css).toMatch(/:where\(\.mt-product a:where\(:not\(\.ant-btn\)\)\)\s*\{\s*color:\s*var\(--color-brand-text\);/);
  });
});
