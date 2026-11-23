import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_IDS, THEMES } from "@/shared/design/generated/tokens";
import { contrastRatio, parseColor } from "@/shared/design/source/theme-validate.mjs";

// Text and non-text state cues must reach their WCAG floors in every theme and mode.
//  - Citation chip text (12-13px) reads at 4.5:1 on its rest fill and on its hover fill.
//  - Working ring, turn flash and checked checkboxes are non-text indicators: 3:1 on canvas and surface.
// The alpha and mix constants below are the values the CSS uses; the source checks tie them to the files.

const CHIP_HOVER_SOFT_SHARE = 84; // color-mix(in srgb, brand-soft 84%, brand): largest share passing 4.5:1 in all cells
const INDICATOR_ALPHA = 75; // brand-text at 75%: the strictest cell needs 73%

type Mode = "light" | "dark";
const CASES = THEME_IDS.flatMap(id =>
  (["light", "dark"] as const).flatMap((mode: Mode) => {
    const definition = THEMES[id];
    const roles = mode === "light" ? definition.roles : definition.dark?.roles;
    return roles ? [{ id, mode, roles }] : [];
  }),
);

const webRoot = process.cwd();
const read = (relative: string) => readFileSync(path.resolve(webRoot, relative), "utf8");

function rgbaOf(hex: string, alpha = 1): string {
  const colour = parseColor(hex);
  if (!colour) throw new Error(`unparseable colour ${hex}`);
  return `rgba(${colour.r}, ${colour.g}, ${colour.b}, ${alpha})`;
}

// sRGB interpolation, as color-mix(in srgb, A p%, B) computes it for opaque colours.
function mixSrgb(shareA: number, a: string, b: string): string {
  const [ca, cb] = [parseColor(a), parseColor(b)];
  if (!ca || !cb) throw new Error("unparseable mix input");
  const p = shareA / 100;
  const channel = (k: "r" | "g" | "b") => p * ca[k] + (1 - p) * cb[k];
  return `rgba(${channel("r")}, ${channel("g")}, ${channel("b")}, 1)`;
}

/** Body of the first rule whose selector starts with `selector`, up to its closing brace. */
function ruleBody(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no rule starts with "${selector}"`);
  return css.slice(start, css.indexOf("}", start) + 1);
}

const CSS = read("app/globals.css");

describe("citation chip text reads at 4.5:1 on its rest and hover fills", () => {
  for (const { id, mode, roles } of CASES) {
    it(`${id} ${mode}`, () => {
      const rest = contrastRatio(rgbaOf(roles.brandSoftForeground), rgbaOf(roles.brandSoft));
      expect(rest, `rest ${rest.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      const hover = mixSrgb(CHIP_HOVER_SOFT_SHARE, roles.brandSoft, roles.brand);
      const hoverRatio = contrastRatio(rgbaOf(roles.brandSoftForeground), hover);
      expect(hoverRatio, `hover ${hoverRatio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("the chip rules use the soft pair and the same hover recipe", () => {
    expect(ruleBody(CSS, 'a[href^="#dt-locator-"]')).toContain("background: var(--color-brand-soft);");
    expect(ruleBody(CSS, 'a[href^="#dt-locator-"]')).toContain("color: var(--color-brand-soft-foreground);");
    expect(ruleBody(CSS, 'a[href^="#dt-locator-"]:hover')).toContain(
      `background: color-mix(in srgb, var(--color-brand-soft) ${CHIP_HOVER_SOFT_SHARE}%, var(--color-brand));`,
    );
  });
});

describe("working ring, turn flash and checked boxes reach 3:1 on canvas and surface", () => {
  for (const { id, mode, roles } of CASES) {
    it(`${id} ${mode}`, () => {
      const indicator = rgbaOf(roles.brandText, INDICATOR_ALPHA / 100);
      for (const bg of ["canvas", "surface"] as const) {
        const ratio = contrastRatio(indicator, rgbaOf(roles[bg]));
        expect(ratio, `indicator on ${bg}: ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(3);
      }
      const checked = contrastRatio(rgbaOf(roles.brandText), rgbaOf(roles.surface));
      expect(checked, `checkbox fill on surface: ${checked.toFixed(2)}`).toBeGreaterThanOrEqual(3);
    });
  }

  it("the working ring uses brand-text at the indicator alpha, and keeps it at full opacity under reduced motion", () => {
    const ring = ruleBody(CSS, ".dt-answerer-mark.is-working::after");
    expect(ring).toContain(`color-mix(in srgb, var(--color-brand-text) ${INDICATOR_ALPHA}%, transparent)`);
    expect(ring).not.toContain("var(--primary)");
    expect(CSS).toMatch(/\.dt-answerer-mark\.is-working::after \{ animation: none; opacity: 1; \}/);
  });

  it("the turn flash uses brand-text at the indicator alpha in every keyframe and reduced-motion frame", () => {
    const keyframes = /@keyframes turn-flash \{([\s\S]*?)\n\}/.exec(CSS)?.[1] ?? "";
    expect(keyframes).not.toContain("var(--primary)");
    expect(keyframes).toContain(`color-mix(in srgb, var(--color-brand-text) ${INDICATOR_ALPHA}%, transparent)`);
    expect(CSS).toContain(`box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-brand-text) ${INDICATOR_ALPHA}%, transparent);`);
  });

  it("checked checkboxes take the brand-text accent in both places that set one", () => {
    expect(read("features/platform/sharing/sharing.module.css")).toContain("accent-color: var(--color-brand-text);");
    expect(read("features/settings/components/ProviderServices.tsx")).toContain("accent-brand-text");
    expect(read("features/settings/components/ProviderServices.tsx")).not.toContain("accent-primary");
  });

  it("the selected canvas block draws its boundary in brand-text at the indicator alpha", () => {
    const block = read("features/studio/canvas/CanvasBlock.tsx");
    const selectedBranch = /selected\s*\n?\s*\?\s*"([^"]+)"/.exec(block)?.[1] ?? "";
    expect(selectedBranch).toContain(`border-brand-text/${INDICATOR_ALPHA}`);
    expect(selectedBranch).not.toMatch(/border-primary/);
  });

  it("the active workspace row draws its boundary and ring in brand-text, not the primary fill", () => {
    const shell = read("features/settings/components/WorkspaceShell.tsx");
    const activeBranch = /active\s*\n?\s*\?\s*"([^"]+)"/.exec(shell)?.[1] ?? "";
    expect(activeBranch).toContain(`border-[color-mix(in_srgb,var(--color-brand-text)_${INDICATOR_ALPHA}%,transparent)]`);
    expect(activeBranch).toContain(`ring-[color-mix(in_srgb,var(--color-brand-text)_${INDICATOR_ALPHA}%,transparent)]`);
    expect(activeBranch).not.toContain("var(--primary)");
  });
});
