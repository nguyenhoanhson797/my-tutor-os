import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HeroArt } from "@/features/market/HeroArt";
import { THEMES, THEME_IDS } from "@/shared/design/generated/tokens";
import { contrastRatio } from "@/shared/design/source/theme-validate.mjs";

const NON_TEXT_MIN = 3;
// Base HeroArt (commit 2e5a364): screen gradient stops and the chip/bezel fill.
const BASE_SCREEN_STOPS = ["#1e293b", "#0b1220"];
const BASE_CHIP = "#0f172a";

function channels(hex: string): number[] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function maxChannelDelta(a: string, b: string): number {
  const ca = channels(a);
  const cb = channels(b);
  return Math.max(...ca.map((c, i) => Math.abs(c - cb[i]!)));
}

describe("HeroArt role choice (light and dark)", () => {
  it("pins the bezel, screen and chip fill classes", () => {
    const { container } = render(<HeroArt />);
    const bezel = container.querySelector('rect[rx="14"]');
    const screen = container.querySelector('rect[rx="9"]');
    const chip = container.querySelector('rect[transform="rotate(6 154 38)"]');
    expect(bezel?.getAttribute("class")).toBe("fill-surface-inverse");
    expect(screen?.getAttribute("class")).toBe("fill-[color:var(--color-art-screen)]");
    expect(chip?.getAttribute("class")).toBe("fill-surface-inverse");
  });

  for (const id of THEME_IDS) {
    const theme = THEMES[id];

    it.skipIf(!theme.hasDark)(`${id} dark: screen clears 3:1 against the bezel`, () => {
      const roles = theme.dark!.roles;
      expect(contrastRatio(roles.artScreen, roles.surfaceInverse)).toBeGreaterThanOrEqual(
        NON_TEXT_MIN,
      );
    });

    it.skipIf(!theme.hasDark)(`${id} dark: the inverse chip clears 3:1 against the canvas`, () => {
      const roles = theme.dark!.roles;
      expect(contrastRatio(roles.surfaceInverse, roles.canvas)).toBeGreaterThanOrEqual(
        NON_TEXT_MIN,
      );
    });
  }

  it("MyTutorOS light: bezel and chips equal the base fill, the screen stays within 6% of the base gradient", () => {
    const roles = THEMES.mytutor.roles;
    expect(roles.surfaceInverse).toBe(BASE_CHIP);
    for (const stop of BASE_SCREEN_STOPS) {
      expect(maxChannelDelta(roles.artScreen, stop)).toBeLessThanOrEqual(15);
    }
  });

  it("High contrast light: the screen stays within 6% of the base gradient", () => {
    const roles = THEMES["mytutor-contrast"].roles;
    for (const stop of BASE_SCREEN_STOPS) {
      expect(maxChannelDelta(roles.artScreen, stop)).toBeLessThanOrEqual(15);
    }
  });
});
