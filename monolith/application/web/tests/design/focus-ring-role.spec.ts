import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Focus indicators must use the focus-ring role (`ring`/`outline-ring`), not
// the brand/primary colour: brand fails 3:1 as a non-text indicator in some
// themes (Pop light 1.58, Friendly dark and High contrast dark 2.96).
const ROOTS = ["features", "app", "shared/ui", "shared/app"].map(dir => path.join(process.cwd(), dir));

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(tsx?|css)$/.test(entry.name) ? [full] : [];
  });
}

const INDICATOR = /(?:outline|ring|border|shadow)-(?:\[|primary|brand)/;
const BRAND_REF = /primary|brand/;

/** Class tokens that set a focus-state indicator from brand/primary. */
function tokenViolations(line: string): string[] {
  return line
    .split(/[\s"'`{}]+/)
    .filter(token => token.includes("focus") && INDICATOR.test(token) && BRAND_REF.test(token));
}

/** CSS rules whose selector has :focus and whose body sets an indicator from brand/primary. */
function cssViolations(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/([^{}]*:focus[^{}]*)\{([^}]*)\}/g)) {
    if (/(?:outline|box-shadow|border(?:-color)?)\s*:[^;]*(?:primary|brand)/.test(match[2]!)) {
      found.push(match[1]!.trim());
    }
  }
  return found;
}

describe("focus indicators use the focus-ring role", () => {
  const files = ROOTS.flatMap(sourceFiles);

  it("scans the feature, app and shared UI trees", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("has no brand/primary focus or focus-visible indicator under features/, app/, shared/ui/, shared/app/", () => {
    const violations: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      const rel = path.relative(process.cwd(), file).replaceAll("\\", "/");
      text.split("\n").forEach((line, index) => {
        for (const token of tokenViolations(line)) violations.push(`${rel}:${index + 1} ${token}`);
      });
      for (const selector of cssViolations(text)) violations.push(`${rel} ${selector}`);
    }
    expect(violations).toEqual([]);
  });
});
