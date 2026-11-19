import { describe, expect, it } from "vitest";
import { THEMES, THEME_IDS } from "@/shared/design/generated/tokens";
import { contrastRatio } from "@/shared/design/source/theme-validate.mjs";

const NON_TEXT_MIN = 3;

describe("glyphs drawn on the brand fill", () => {
  for (const id of THEME_IDS) {
    const theme = THEMES[id];

    it(`${id} light: brand foreground clears 3:1 on brand`, () => {
      expect(
        contrastRatio(theme.roles.brandForeground, theme.roles.brand),
      ).toBeGreaterThanOrEqual(NON_TEXT_MIN);
    });

    it.skipIf(!theme.hasDark)(`${id} dark: brand foreground clears 3:1 on brand`, () => {
      const roles = theme.dark!.roles;
      expect(contrastRatio(roles.brandForeground, roles.brand)).toBeGreaterThanOrEqual(
        NON_TEXT_MIN,
      );
    });
  }

  it("white glyphs fail on the Pop brand, which is why the override exists", () => {
    expect(contrastRatio("#ffffff", THEMES.pop.roles.brand)).toBeLessThan(NON_TEXT_MIN);
  });
});
