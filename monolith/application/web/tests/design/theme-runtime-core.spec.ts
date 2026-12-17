import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { THEMES, THEME_IDS } from "@/shared/design/generated/tokens";
import { getThemeDefinition, isKnownThemeId, themeHasDark } from "@/shared/design/runtime-core";

// The root shell paints a theme on every route. That path must not download the
// theme engine: the validator, the compiler, the generated antd themes or the
// raw built-in theme sources are only needed to register or preview a theme.
const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.resolve(root, file), "utf8");

// The modules that make up the shell theme path: ThemeProvider renders on every
// route, theme.ts is its persistence/resolution, runtime-core is its registry.
const SHELL_PATH = [
  "shared/design/ThemeProvider.tsx",
  "shared/design/theme.ts",
  "shared/design/runtime-core.ts",
];

const HEAVY_SPECIFIERS = [
  "generated/theme-sources",
  "generated/antd-themes",
  "design/runtime",
  "runtime",
  "source/theme-compile.mjs",
  "source/theme-validate.mjs",
  "source/legacy-aliases.mjs",
];

function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  for (const match of source.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+["']([^"']+)["']/gm)) {
    specifiers.push(match[1]);
  }
  for (const match of source.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) specifiers.push(match[1]);
  return specifiers;
}

function importsHeavy(specifier: string): boolean {
  if (specifier === "antd" || specifier.startsWith("antd/")) return true;
  return HEAVY_SPECIFIERS.some(
    (heavy) => specifier === heavy || specifier === `./${heavy}` || specifier.endsWith(`/${heavy}`),
  );
}

describe("the shell theme path stays free of the theme engine", () => {
  it("imports no theme sources, compiler, validator or antd themes", () => {
    for (const file of SHELL_PATH) {
      const specifiers = importSpecifiers(read(file));
      for (const specifier of specifiers) {
        expect(importsHeavy(specifier), `${file} imports ${specifier}`).toBe(false);
      }
    }
  });

  it("keeps runtime-core on the generated token definitions only", () => {
    expect(importSpecifiers(read("shared/design/runtime-core.ts"))).toEqual([
      "./generated/tokens",
    ]);
  });

  it("no longer ships the raw built-in sources in the generated tokens", () => {
    const tokens = read("shared/design/generated/tokens.ts");
    expect(tokens).not.toContain("BUILTIN_THEME_SOURCES");
    // The compiled definitions the shell reads stay generated there.
    for (const id of THEME_IDS) expect(tokens).toContain(`"${id}"`);

    const sources = read("shared/design/generated/theme-sources.ts");
    expect(sources).toContain("export const BUILTIN_THEME_SOURCES");
    // The engine imports the split file, so validation still sees every source.
    expect(read("shared/design/runtime.ts")).toContain("generated/theme-sources");
  });

  it("still validates and lists every built-in theme through the full runtime", async () => {
    const runtime = await import("@/shared/design/runtime");
    const listing = runtime.listThemes();
    expect(listing.map((theme) => theme.id)).toEqual([...THEME_IDS]);
    for (const id of THEME_IDS) {
      expect(themeHasDark(id), id).toBe(THEMES[id].hasDark);
      expect(isKnownThemeId(id), id).toBe(true);
      expect(getThemeDefinition(id)?.id, id).toBe(id);
      expect(runtime.getAntdTokens(id, "light"), id).not.toBeNull();
    }
    expect(runtime.isKnownThemeId("no-such-theme")).toBe(false);
    expect(runtime.getAntdTokens("no-such-theme", "light")).toBeNull();
  });
});
