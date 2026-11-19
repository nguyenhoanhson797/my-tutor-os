import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { LEGACY_ALIASES } from "@/shared/design/source/legacy-aliases.mjs";

// Run from the web root (vitest and the node lane both do).
const webRoot = process.cwd();
const read = (relative: string) => fs.readFileSync(path.join(webRoot, relative), "utf8");
const tokensCss = read("shared/design/generated/tokens.css");
const tailwindTheme = read("shared/design/generated/tailwind-theme.cjs");

describe("destructive legacy aliases and utilities", () => {
  it("map the danger fill foreground and the danger tint pair to theme roles", () => {
    expect(LEGACY_ALIASES["--destructive-foreground"]).toBe("--color-danger-foreground");
    expect(LEGACY_ALIASES["--destructive-surface"]).toBe("--color-danger-soft");
    expect(LEGACY_ALIASES["--destructive-soft-foreground"]).toBe("--color-danger-soft-foreground");
  });

  it("emit the aliases as theme-following variables in the shared block", () => {
    expect(tokensCss).toContain("--destructive-foreground: var(--color-danger-foreground);");
    expect(tokensCss).toContain("--destructive-surface: var(--color-danger-soft);");
    expect(tokensCss).toContain("--destructive-soft-foreground: var(--color-danger-soft-foreground);");
  });

  it("expose destructive surface and soft-foreground as Tailwind colour keys", () => {
    expect(tailwindTheme).toMatch(
      /"destructive": \{[\s\S]*?"surface": "color-mix\(in srgb, var\(--destructive-surface\)/,
    );
    expect(tailwindTheme).toMatch(
      /"destructive": \{[\s\S]*?"soft-foreground": "color-mix\(in srgb, var\(--destructive-soft-foreground\)/,
    );
  });
});
