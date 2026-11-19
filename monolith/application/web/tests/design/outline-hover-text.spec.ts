import { describe, expect, it } from "vitest";
import { THEME_IDS, THEMES } from "@/shared/design/generated/tokens";
import { contrastRatio } from "@/shared/design/source/theme-validate.mjs";

// An outline primary button's hover text is the brand hover colour where that colour reads
// at 4.5:1 on the surface, the canvas and the brand tint (its hover background). Where it
// does not, the text takes brandText. The chosen role is derived per theme and mode.

const HOVER_TEXT = "--color-brand-hover-text";
const BACKGROUNDS = ["surface", "canvas", "brandSoft"] as const;

function sourceOf(id: (typeof THEME_IDS)[number], mode: "light" | "dark") {
  const definition = THEMES[id];
  if (mode === "light") return { roles: definition.roles, cssVars: definition.cssVars };
  return definition.dark ? { roles: definition.dark.roles, cssVars: definition.dark.cssVars } : null;
}

const CASES = THEME_IDS.flatMap(id =>
  (["light", "dark"] as const).flatMap(mode => {
    const source = sourceOf(id, mode);
    return source ? [{ id, mode, ...source }] : [];
  }),
);

describe("outline primary hover text reads at 4.5:1 in every theme and mode", () => {
  for (const { id, mode, roles, cssVars } of CASES) {
    it(`${id} ${mode}`, () => {
      const value = cssVars[HOVER_TEXT];
      const chosen = value === "var(--color-brand-hover)" ? "brandHover" : value === "var(--color-brand-text)" ? "brandText" : null;
      expect(chosen, `${HOVER_TEXT} is ${value}`).not.toBeNull();
      for (const bg of BACKGROUNDS) {
        const ratio = contrastRatio(roles[chosen!], roles[bg]);
        expect(ratio, `${chosen} on ${bg}: ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`${id} ${mode} takes brandHover only when brandHover reads at 4.5:1 on all three`, () => {
      const passes = BACKGROUNDS.every(bg => contrastRatio(roles.brandHover, roles[bg]) >= 4.5);
      expect(cssVars[HOVER_TEXT]).toBe(passes ? "var(--color-brand-hover)" : "var(--color-brand-text)");
    });
  }
});

describe("MyTutorOS light keeps the base hover colour", () => {
  it("the hover text is the base brandHover, #6d28d9", () => {
    expect(THEMES.mytutor.roles.brandHover).toBe("#6d28d9");
    expect(THEMES.mytutor.cssVars[HOVER_TEXT]).toBe("var(--color-brand-hover)");
  });
});
