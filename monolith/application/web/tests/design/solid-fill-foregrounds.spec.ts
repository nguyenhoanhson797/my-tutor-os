import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Solid fills take their glyph or label colour from the theme's *Foreground role.
// A hard-coded white in these files breaks that in dark modes and on pale fills.
const APP_ROOT = path.resolve(__dirname, "..", "..");

const FILES = [
  "shared/ui/antd-overrides.css",
  "shared/ui/IconChip.tsx",
  "shared/ui/control-class.ts",
  "shared/ui/control-chrome.css",
  "shared/blocks/blocks.module.css",
  "features/app-shell/AccountMenu.tsx",
  "features/app-shell/TopNav.tsx",
];

// `white` as a colour value only: not part of a compound such as `white-space` or `text-white`.
const HARD_WHITE = [/#fff(?:fff)?\b/i, /(?<![\w-])white(?![\w-])/i, /\btext-white\b/, /\bbg-white\b/];

/** Removes block and line comments so prose such as "antd paints these white" is ignored. */
export function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

export function findHardWhite(source: string): string[] {
  const code = stripComments(source);
  return HARD_WHITE.flatMap(pattern => code.match(new RegExp(pattern.source, "gi")) ?? []);
}

describe("solid fills take their foreground role, never a hard-coded white", () => {
  for (const file of FILES) {
    it(`${file} has no hard-coded white`, () => {
      const source = fs.readFileSync(path.join(APP_ROOT, file), "utf8");
      expect(findHardWhite(source)).toEqual([]);
    });
  }

  it("the check catches each form of white it guards against", () => {
    expect(findHardWhite("color: #ffffff;")).toEqual(["#ffffff"]);
    expect(findHardWhite("color: #FFF;")).toEqual(["#FFF"]);
    expect(findHardWhite("color-mix(in srgb, var(--x) 88%, white)")).toEqual(["white"]);
    expect(findHardWhite('<span className="text-white" />')).toEqual(["text-white"]);
    expect(findHardWhite('<span className="bg-white" />')).toEqual(["bg-white"]);
  });

  it("ignores comments and the words that merely contain white", () => {
    expect(findHardWhite("/* antd paints these white */ color: var(--color-ink-foreground);")).toEqual([]);
    expect(findHardWhite("// text-white was removed\nconst x = 1;")).toEqual([]);
  });
});
