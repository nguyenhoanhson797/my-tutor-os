import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  ALLOW_RAW_MARKER,
  RAW_DESIGN_CLASS_PATTERNS,
  cssDeclarationViolation,
  hasRawFixedLength,
  isRawRadiusValue,
  isRawShadowValue,
  markerReason,
  scanSource,
} from "@/eslint/raw-design-classes.mjs";

// Run from the web root (vitest and the node lane both do).
const webRoot = process.cwd();

// Every product source root is scanned, including the whole tree. The
// exclusions are the kit and the token source, which own the raw values by design.
// Tests and vendored third-party source are not under these roots.
const SCAN_FOLDERS = ["features", "components", "app", "shared"];
const SCAN_EXCLUDED_PREFIXES = ["shared/ui/", "shared/design/"];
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

type Hit = { at: string; text: string; why?: string };

function scan(): { hits: Hit[]; missingReasons: Hit[] } {
  const hits: Hit[] = [];
  const missingReasons: Hit[] = [];
  for (const folder of SCAN_FOLDERS) {
    for (const file of sourceFiles(folder)) {
      const relative = path.relative(webRoot, file).split(path.sep).join("/");
      if (SCAN_EXCLUDED_PREFIXES.some(prefix => relative.startsWith(prefix))) continue;
      const result = scanSource(fs.readFileSync(file, "utf8"), path.extname(file));
      for (const hit of result.hits) hits.push({ at: `${relative}:${hit.line}`, text: hit.text, why: hit.why });
      for (const miss of result.missingReasons) {
        missingReasons.push({ at: `${relative}:${miss.line}`, text: miss.text });
      }
    }
  }
  return { hits, missingReasons };
}

describe("feature code uses theme-owned radius, shadow and colour values", () => {
  const { hits, missingReasons } = scan();

  it("has no raw radius, shadow, palette, white/black, hex/rgb or brand-as-text value outside the escape hatch", () => {
    const report = hits.map(hit => `${hit.at}  ${hit.why}: ${hit.text}`).join("\n");
    expect(hits, `raw design values in product code:\n${report}`).toEqual([]);
  });

  it("gives every escape-hatch marker a one-line reason", () => {
    const report = missingReasons.map(miss => `${miss.at}  ${miss.text}`).join("\n");
    expect(missingReasons, `markers without a reason:\n${report}`).toEqual([]);
  });
});

describe("escape-hatch marker", () => {
  it("reads the reason as the text before a block-comment closer", () => {
    expect(markerReason(`x /* ${ALLOW_RAW_MARKER} vendor logo colour */`)).toBe("vendor logo colour");
  });

  it("treats a marker with only a closer as having no reason", () => {
    expect(markerReason(`x /* ${ALLOW_RAW_MARKER} */`)).toBe("");
    expect(scanSource(`x /* ${ALLOW_RAW_MARKER} */`, ".tsx").missingReasons).toHaveLength(1);
  });

  it("allows a raw line when the marker with a reason is on the same line", () => {
    const { hits } = scanSource(`.a { border-radius: 6px; } /* ${ALLOW_RAW_MARKER} 6px tag corner */`, ".css");
    expect(hits).toEqual([]);
  });

  it("allows a raw line when the marker with a reason is on the line directly above", () => {
    const code = [`/* ${ALLOW_RAW_MARKER} fixed code surface */`, ".a { background: #292524; }"].join("\n");
    expect(scanSource(code, ".css").hits).toEqual([]);
  });

  it("does not allow a raw line two lines below the marker", () => {
    const code = [`/* ${ALLOW_RAW_MARKER} some reason */`, "", ".a { background: #292524; }"].join("\n");
    expect(scanSource(code, ".css").hits).toHaveLength(1);
  });

  it("does not let a marker with an empty reason allow the line below it", () => {
    const code = [`/* ${ALLOW_RAW_MARKER} */`, ".a { background: #292524; }"].join("\n");
    const result = scanSource(code, ".css");
    expect(result.hits).toHaveLength(1);
    expect(result.missingReasons).toHaveLength(1);
  });
});

describe("raw design patterns: tricky strings", () => {
  const flagged = (line: string) =>
    RAW_DESIGN_CLASS_PATTERNS.some(pattern => pattern.test(line)) || hasRawFixedLength(line);

  const MUST_MATCH = [
    // brand used as text, class and declaration forms
    "text-primary",
    "hover:text-primary",
    "text-primary/80",
    "text-brand",
    "text-brand/50",
    "text-[var(--primary)]",
    "text-[color:var(--primary)]",
    "text-[var(--color-brand)]",
    "text-[color:var(--color-brand)]",
    "color: var(--primary);",
    "color: var(--color-brand);",
    'style={{ color: "var(--primary)" }}',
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
    // size names and arbitrary forms for radius and shadow, including xs and inner
    "rounded-xs",
    "rounded-t-xs",
    "rounded-(--radius)",
    "shadow-xs",
    "shadow-inner",
    "shadow-(--shadow-x)",
    "rounded-[10px]",
    "shadow-[0_1px_2px_black]",
    "rounded-sm",
    "shadow-lg",
    // colour values, palette and hex
    "#fff",
    "#1a2b3c",
    "rgba(0, 0, 0, 0.5)",
    "text-slate-500",
    // arbitrary pixel font sizes and fixed weights
    "text-[13px]",
    "md:text-[12.5px]",
    "font-medium",
    "hover:font-semibold",
    "font-bold",
    "font-extrabold",
    // a fixed height on a hand-built control
    "inline-flex h-9 items-center rounded-control px-4",
    "rounded-control min-h-10 w-full",
    "h-8 w-full rounded-control",
    // arbitrary fixed lengths belong in the token source
    "w-[320px]",
    "min-w-[16rem]",
    "gap-[3px]",
    "max-h-[calc(100dvh-15rem)]",
    "md:min-h-[240px]",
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
    "text-brand-soft-foreground",
    "text-brand-strong",
    "text-brand-hover",
    "text-primary-foreground",
    "text-[var(--color-brand-text)]",
    "text-[color:var(--color-brand-foreground)]",
    "color: var(--color-brand-text);",
    "color: var(--color-brand-foreground);",
    "border-color: var(--color-brand);",
    "accent-color: var(--color-brand);",
    "background-color: var(--primary);",
    "bg-blackout",
    "text-whiteboard",
    // type steps, roles, theme weights, em-relative sizes and token control sizes
    "text-sm",
    "text-size-compact",
    "text-heading-2",
    "text-[0.8em]",
    "font-label",
    "font-strong",
    "font-heading",
    "font-normal",
    "font-mono",
    "inline-flex h-control items-center rounded-control px-4",
    "rounded-control min-h-control-sm",
    "flex h-10 w-10 items-center justify-center rounded-full",
    "h-9 w-9 shrink-0",
    // named token dimensions and fluid expressions are not fixed lengths
    "w-field",
    "min-w-task-model",
    "size-avatar-md",
    "gap-heatmap",
    "max-w-[var(--layout-content-feature)]",
    "max-h-[calc(100dvh-var(--layout-chrome-height))]",
    "max-w-[38ch]",
    "max-w-[85%]",
    // property access and identifiers that contain the words
    "shape.shadow.control.map((layer) => layer)",
    'data-testid="shadow-root"',
    // a selector or anchor that starts with a hash but is not a hex colour
    "#platform-main {",
    'href="#add-course"',
    '"/market#reviews"',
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

describe("CSS declarations: radius and box-shadow", () => {
  it("flags literal radius lengths", () => {
    expect(cssDeclarationViolation("  border-radius: 10px;")).not.toBeNull();
    expect(cssDeclarationViolation(".a { border-radius: 999px; }")).not.toBeNull();
    expect(cssDeclarationViolation("  border-radius: 0 10px 10px 0;")).not.toBeNull();
    expect(cssDeclarationViolation("  border-top-left-radius: 6px;")).not.toBeNull();
    expect(cssDeclarationViolation("  border-radius: 0.5rem;")).not.toBeNull();
  });

  it("passes zero, percentages, inherit, none and theme variables", () => {
    expect(cssDeclarationViolation("  border-radius: 0;")).toBeNull();
    expect(cssDeclarationViolation("  border-radius: 0 0 0 0;")).toBeNull();
    expect(cssDeclarationViolation("  border-radius: 50%;")).toBeNull();
    expect(cssDeclarationViolation("  border-radius: inherit;")).toBeNull();
    expect(cssDeclarationViolation("  border-radius: var(--radius-card);")).toBeNull();
    expect(cssDeclarationViolation("  border-radius: 0 var(--radius-control) var(--radius-control) 0;")).toBeNull();
  });

  it("does not read a custom property named radius as a declaration", () => {
    expect(cssDeclarationViolation("  --radius-card: 16px;")).toBeNull();
    expect(cssDeclarationViolation("  --radius: 8px;")).toBeNull();
  });

  it("flags white and black keywords in a box-shadow", () => {
    expect(cssDeclarationViolation("  box-shadow: 0 0 0 1px white;")).not.toBeNull();
    expect(cssDeclarationViolation("  box-shadow: inset 0 1px black;")).not.toBeNull();
  });

  it("passes theme shadows, theme variables inside a box-shadow, and none", () => {
    expect(cssDeclarationViolation("  box-shadow: var(--shadow-card);")).toBeNull();
    expect(cssDeclarationViolation("  box-shadow: 0 1px 0 1px var(--border);")).toBeNull();
    expect(cssDeclarationViolation("  box-shadow: none;")).toBeNull();
  });

  it("gives the value helpers the same answers", () => {
    expect(isRawRadiusValue("12px")).toBe(true);
    expect(isRawRadiusValue("var(--radius-md)")).toBe(false);
    expect(isRawShadowValue("0 0 0 1px white")).toBe(true);
    expect(isRawShadowValue("0 0 0 1px var(--color-border)")).toBe(false);
  });

  it("detects arbitrary fixed lengths without flagging token references", () => {
    expect(hasRawFixedLength("w-[320px]")).toBe(true);
    expect(hasRawFixedLength("gap-[3px]")).toBe(true);
    expect(hasRawFixedLength("max-h-[calc(100dvh-15rem)]")).toBe(true);
    expect(hasRawFixedLength("max-w-[var(--dimension-content-feature)]")).toBe(false);
    expect(hasRawFixedLength("max-w-[38ch]")).toBe(false);
    expect(hasRawFixedLength("max-w-[85%]")).toBe(false);
  });

  it("applies the declaration checks to CSS files only", () => {
    expect(scanSource("  border-radius: 10px;", ".css").hits).toHaveLength(1);
    expect(scanSource("const s = { borderRadius: 10 };", ".tsx").hits).toEqual([]);
  });
});
