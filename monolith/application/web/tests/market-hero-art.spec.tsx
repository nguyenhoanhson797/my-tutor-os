import fs from "node:fs";
import path from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HeroArt } from "@/features/market/HeroArt";
import { THEMES, THEME_IDS } from "@/shared/design/generated/tokens";
import { contrastRatio } from "@/shared/design/source/theme-validate.mjs";

const NON_TEXT_MIN = 3;
const webRoot = process.cwd();
const readWeb = (rel: string) => fs.readFileSync(path.join(webRoot, rel), "utf8");

// Base HeroArt (commit 2e5a364). Its colour literals, in document order, are the specification
// for the legacy illustration palette (48 slots, 34 distinct --art-* properties).
const BASE_SEQUENCE = [
  "#0f172a", "#0f172a", "#1e293b", "#0b1220", "#e2e8f0", "#94a3b8",
  "#7dd3fc", "#a7f3d0", "#bae6fd", "#a7f3d0", "#fde68a", "#0f172a",
  "#f87171", "#fbbf24", "#34d399", "#38bdf8", "#fbbf24", "#34d399",
  "#c084fc", "#7dd3fc", "#f472b6", "#38bdf8", "#1e293b", "#64748b",
  "#fbbf24", "#1c1917", "#f97316", "#ffffff", "#2563eb", "#ffffff",
  "#0f172a", "#7dd3fc", "#7c3aed", "#ffffff", "#0b1220", "#38bdf8",
  "#38bdf8", "#38bdf8", "#7dd3fc", "#115e59", "#2dd4bf", "#2dd4bf",
  "#2dd4bf", "#fbbf24", "#38bdf8", "#34d399", "#60a5fa", "#f472b6",
];

// One entry per --art-* property: the base literal it must hold in the two legacy themes.
const LEGACY_PALETTE: Record<string, string> = {
  "--art-flood": "#0f172a",
  "--art-screen-top": "#1e293b",
  "--art-screen-bottom": "#0b1220",
  "--art-base-top": "#e2e8f0",
  "--art-base-bottom": "#94a3b8",
  "--art-orbit-blue": "#7dd3fc",
  "--art-orbit-teal": "#a7f3d0",
  "--art-blob-blue": "#bae6fd",
  "--art-blob-teal": "#a7f3d0",
  "--art-blob-amber": "#fde68a",
  "--art-dark-surface": "#0f172a",
  "--art-window-red": "#f87171",
  "--art-amber": "#fbbf24",
  "--art-green": "#34d399",
  "--art-sky": "#38bdf8",
  "--art-violet-light": "#c084fc",
  "--art-blue-light": "#7dd3fc",
  "--art-pink": "#f472b6",
  "--art-hidden-shape": "#1e293b",
  "--art-keyboard": "#64748b",
  "--art-star": "#fbbf24",
  "--art-star-glyph": "#1c1917",
  "--art-chip-orange": "#f97316",
  "--art-rose-glyph": "#ffffff",
  "--art-chip-blue": "#2563eb",
  "--art-brand-glyph": "#ffffff",
  "--art-glyph-light": "#7dd3fc",
  "--art-violet": "#7c3aed",
  "--art-violet-glyph": "#ffffff",
  "--art-atom-chip": "#0b1220",
  "--art-atom-orbit": "#38bdf8",
  "--art-teal-deep": "#115e59",
  "--art-db-glyph": "#2dd4bf",
  "--art-blue": "#60a5fa",
};

// Default mapping: the theme role each property uses in every other theme and in dark mode.
const DEFAULT_ROLE: Record<string, string> = {
  "--art-flood": "var(--color-ink)",
  "--art-screen-top": "var(--color-art-screen)",
  "--art-screen-bottom": "var(--color-art-screen)",
  "--art-base-top": "var(--color-border)",
  "--art-base-bottom": "var(--color-border-strong)",
  "--art-orbit-blue": "var(--info)",
  "--art-orbit-teal": "var(--teal)",
  "--art-blob-blue": "var(--info-surface)",
  "--art-blob-teal": "var(--teal-surface)",
  "--art-blob-amber": "var(--warning-surface)",
  "--art-dark-surface": "var(--color-surface-inverse)",
  "--art-window-red": "var(--destructive)",
  "--art-amber": "var(--warning)",
  "--art-green": "var(--success)",
  "--art-sky": "var(--info)",
  "--art-violet-light": "var(--violet)",
  "--art-blue-light": "var(--info)",
  "--art-pink": "var(--rose)",
  "--art-hidden-shape": "var(--ink)",
  "--art-keyboard": "var(--color-text-subtle)",
  "--art-star": "var(--star)",
  "--art-star-glyph": "var(--color-star-foreground)",
  "--art-chip-orange": "var(--rose)",
  "--art-rose-glyph": "var(--color-rose-foreground)",
  "--art-chip-blue": "var(--color-brand)",
  "--art-brand-glyph": "var(--color-brand-foreground)",
  "--art-glyph-light": "var(--color-surface)",
  "--art-violet": "var(--violet)",
  "--art-violet-glyph": "var(--color-violet-foreground)",
  "--art-atom-chip": "var(--color-surface-inverse)",
  "--art-atom-orbit": "var(--color-surface)",
  "--art-teal-deep": "var(--teal)",
  "--art-db-glyph": "var(--color-teal-foreground)",
  "--art-blue": "var(--info)",
};

const ART_REF = /(?:(?:fill|stroke)-\[color:var\((--art-[\w-]+)\)\])|(?:(?:stopColor|floodColor): "var\((--art-[\w-]+)\)")/g;

/** Every --art-* name in document order, from the illustration source. */
function artSlots(source: string): string[] {
  return [...source.matchAll(ART_REF)].map(m => (m[1] ?? m[2]) as string);
}

type CssBlock = { selectors: string[]; body: string };

/** Innermost CSS blocks (comments removed); enough for the flat rules the art uses. */
function cssBlocks(css: string): CssBlock[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({
    selectors: (m[1] as string).split(";").pop()!.split(",").map(s => s.trim()).filter(Boolean),
    body: m[2] as string,
  }));
}

function declarations(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1] as string] = (m[2] as string).trim();
  return out;
}

const OVERRIDE_SELECTORS = [
  ':root[data-theme="mytutor"]:not([data-mode="dark"]) .dt-hero-art',
  ':root[data-theme="mytutor-contrast"]:not([data-mode="dark"]) .dt-hero-art',
];

function artBlocks() {
  const blocks = cssBlocks(readWeb("app/globals.css"));
  const defaults = blocks.find(b => b.selectors.length === 1 && b.selectors[0] === ".dt-hero-art");
  const override = blocks.find(b => b.selectors.some(s => s.endsWith(" .dt-hero-art")));
  return { defaults, override };
}

describe("HeroArt colours come from --art-* variables", () => {
  const source = readWeb("features/market/HeroArt.tsx");

  it("has no raw colour value in the illustration source", () => {
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source).not.toMatch(/\b(?:rgba?|hsla?|oklch|oklab)\(/);
  });

  it("uses only --art-* variables for every fill, stroke and stop colour", () => {
    const paints = [...source.matchAll(/\b(?:fill|stroke)="([^"]*)"/g)].map(m => m[1] as string);
    for (const value of paints) expect(value === "none" || value.startsWith("url(#")).toBe(true);
    const classes = [...source.matchAll(/className="([^"]*)"/g)]
      .flatMap(m => (m[1] as string).split(/\s+/))
      .filter(token => /^(?:fill|stroke)-/.test(token));
    for (const token of classes) expect(token).toMatch(/^(?:fill|stroke)-\[color:var\(--art-[\w-]+\)\]$/);
    const styles = [...source.matchAll(/(?:floodColor|stopColor): "([^"]*)"/g)].map(m => m[1] as string);
    for (const value of styles) expect(value).toMatch(/^var\(--art-[\w-]+\)$/);
  });

  it("renders the laptop screen as the diagonal gradient and the bezel from the dark-surface variable", () => {
    const { container } = render(<HeroArt />);
    const screen = container.querySelector('rect[rx="9"]');
    const bezel = container.querySelector('rect[rx="14"]');
    expect(screen?.getAttribute("fill")).toBe("url(#hero-screen)");
    expect(bezel?.getAttribute("class")).toBe("fill-[color:var(--art-dark-surface)]");
    const stops = [...container.querySelectorAll("#hero-screen stop")].map(s => s.getAttribute("style"));
    expect(stops).toEqual(["stop-color: var(--art-screen-top);", "stop-color: var(--art-screen-bottom);"]);
    const gradient = container.querySelector("#hero-screen");
    expect([gradient?.getAttribute("x1"), gradient?.getAttribute("y1"), gradient?.getAttribute("x2"), gradient?.getAttribute("y2")])
      .toEqual(["0", "0", "1", "1"]);
  });

  it("the root layout loads globals.css, where the palette lives", () => {
    expect(readWeb("app/layout.tsx")).toContain('import "./globals.css";');
  });
});

describe("HeroArt legacy illustration palette", () => {
  const { defaults, override } = artBlocks();

  it("is scoped to the mytutor and mytutor-contrast themes in light modes only", () => {
    expect(override?.selectors).toEqual(OVERRIDE_SELECTORS);
    for (const selector of override!.selectors) {
      expect(selector).toContain(':not([data-mode="dark"])');
      expect(selector.replace(':not([data-mode="dark"])', "")).not.toContain('data-mode="dark"');
    }
    const others = THEME_IDS.filter(id => id !== "mytutor" && id !== "mytutor-contrast");
    for (const id of others) {
      for (const selector of override!.selectors) expect(selector).not.toContain(`"${id}"`);
    }
  });

  it("pins every override value to the base HeroArt literal", () => {
    const decls = declarations(override!.body);
    expect(Object.keys(decls).sort()).toEqual(Object.keys(LEGACY_PALETTE).sort());
    for (const [name, literal] of Object.entries(LEGACY_PALETTE)) {
      expect(decls[name], name).toBe(literal);
    }
  });

  it("maps each illustration slot, in base order, to its base literal", () => {
    const slots = artSlots(readWeb("features/market/HeroArt.tsx"));
    expect(slots).toHaveLength(BASE_SEQUENCE.length);
    slots.forEach((name, i) => {
      expect(LEGACY_PALETTE[name], `${name} at slot ${i + 1}`).toBe(BASE_SEQUENCE[i]);
    });
  });

  it("keeps the default mapping to the theme roles every other theme and dark mode uses", () => {
    expect(defaults).toBeDefined();
    expect(declarations(defaults!.body)).toEqual(DEFAULT_ROLE);
  });

  it("does not put any raw colour in the default rule", () => {
    for (const value of Object.values(declarations(defaults!.body))) expect(value).toMatch(/^var\(--[\w-]+\)$/);
  });
});

describe("HeroArt role choice (light and dark)", () => {
  for (const id of THEME_IDS) {
    const theme = THEMES[id];

    it.skipIf(!theme.hasDark)(`${id} dark: screen clears 3:1 against the bezel`, () => {
      const roles = theme.dark!.roles;
      expect(contrastRatio(roles.artScreen, roles.surfaceInverse)).toBeGreaterThanOrEqual(NON_TEXT_MIN);
    });

    it.skipIf(!theme.hasDark)(`${id} dark: the inverse chip clears 3:1 against the canvas`, () => {
      const roles = theme.dark!.roles;
      expect(contrastRatio(roles.surfaceInverse, roles.canvas)).toBeGreaterThanOrEqual(NON_TEXT_MIN);
    });
  }
});
