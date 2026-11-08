import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { ALLOW_RAW_MARKER, RAW_DESIGN_CLASS_PATTERNS } from "@/eslint/raw-design-classes.mjs";

// Run from the web root (vitest and the node lane both do).
const webRoot = process.cwd();

// Folders migrated to theme-owned classes. Tasks 10-11 append their folders here.
// Batch A (Task 9): learner surfaces.
// Batch B (Task 10): discover, platform, studio, product shell, multi-user, operator.
const SCAN_FOLDERS = [
  "features/app-shell",
  "features/learner-home",
  "features/my-courses",
  "features/learning-path",
  "features/player",
  "features/tutor",
  "features/market",
  "features/platform",
  "features/studio",
  "features/product-shell",
  "features/multi-user",
  "features/operator",
];
// Scanned as raw text, comments included. Only these extensions carry design classes or colours.
const EXTENSIONS = new Set([".ts", ".tsx", ".css"]);

function sourceFiles(folder: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!EXTENSIONS.has(path.extname(entry.name))) continue;
      // Test files are exempt (the scan targets product code only).
      if (/\.(test|spec)\./.test(entry.name)) continue;
      out.push(full);
    }
  };
  walk(path.join(webRoot, folder));
  return out;
}

type Hit = { at: string; text: string };

function scan(): { hits: Hit[]; allowed: Hit[] } {
  const hits: Hit[] = [];
  const allowed: Hit[] = [];
  for (const folder of SCAN_FOLDERS) {
    for (const file of sourceFiles(folder)) {
      const relative = path.relative(webRoot, file).split(path.sep).join("/");
      fs.readFileSync(file, "utf8")
        .split(/\r?\n/)
        .forEach((line, index) => {
          if (!RAW_DESIGN_CLASS_PATTERNS.some(pattern => pattern.test(line))) return;
          const hit = { at: `${relative}:${index + 1}`, text: line.trim() };
          if (line.includes(ALLOW_RAW_MARKER)) allowed.push(hit);
          else hits.push(hit);
        });
    }
  }
  return { hits, allowed };
}

describe("feature code uses theme-owned radius, shadow and colour classes", () => {
  const { hits, allowed } = scan();

  it("has no raw radius, shadow, palette, white/black or hex/rgb values outside the escape hatch", () => {
    const report = hits.map(hit => `${hit.at}  ${hit.text}`).join("\n");
    expect(hits, `raw design values in feature code:\n${report}`).toEqual([]);
  });

  it("gives every escape-hatch use a one-line reason", () => {
    for (const hit of allowed) {
      const reason = hit.text.split(ALLOW_RAW_MARKER)[1]?.trim() ?? "";
      expect(reason.length, `${hit.at} needs a reason after ${ALLOW_RAW_MARKER}`).toBeGreaterThan(0);
    }
  });
});

describe("raw design patterns: tricky strings", () => {
  const flagged = (line: string) => RAW_DESIGN_CLASS_PATTERNS.some(pattern => pattern.test(line));

  const MUST_MATCH = [
    // brand used as text
    "text-primary",
    "hover:text-primary",
    "text-primary/80",
    "text-[var(--primary)]",
    "text-[color:var(--primary)]",
    "text-[var(--color-brand)]",
    "text-[color:var(--color-brand)]",
    // white and black with every colour prefix
    "bg-white",
    "text-white",
    "text-black/70",
    "from-white",
    "shadow-white",
    "accent-black",
    "caret-white",
    "ring-offset-white",
    // colour functions beyond rgb
    "hsl(210 40% 50%)",
    "hsla(210, 40%, 50%, 0.5)",
    "oklch(0.7 0.1 200)",
    "oklab(0.7 0.1 0.1)",
    "lch(70% 40 200)",
    // size names and arbitrary forms for radius and shadow, including xs
    "rounded-xs",
    "rounded-t-xs",
    "rounded-(--radius)",
    "shadow-xs",
    "shadow-(--shadow-x)",
    "rounded-[10px]",
    "shadow-[0_1px_2px_black]",
    "rounded-sm",
    "shadow-lg",
    // colour values, palette and layout-free hex
    "#fff",
    "#1a2b3c",
    "rgba(0, 0, 0, 0.5)",
    "text-slate-500",
  ];

  const MUST_NOT_MATCH = [
    // theme-owned radius and shadow utilities
    "rounded-control",
    "rounded-card",
    "rounded-chip",
    "rounded-full",
    "rounded-panel",
    "shadow-card",
    "shadow-control",
    "shadow-raised",
    "shadow-popover",
    // CSS properties and named theme shadows are not design classes
    "box-shadow: var(--shadow-popover);",
    "drop-shadow-lg",
    "text-shadow-lg",
    // theme colour utilities
    "bg-primary",
    "text-brand-text",
    "text-primary-foreground",
    "text-[var(--color-brand-text)]",
    "text-[color:var(--color-brand-foreground)]",
    "bg-blackout",
    "text-whiteboard",
    // a selector that starts with a hash but is not a hex colour
    "#platform-main {",
  ];

  for (const line of MUST_MATCH) {
    it(`flags ${line}`, () => {
      expect(flagged(line)).toBe(true);
    });
  }

  for (const line of MUST_NOT_MATCH) {
    it(`does not flag ${line}`, () => {
      expect(flagged(line)).toBe(false);
    });
  }
});
