import { describe, expect, it } from "vitest";
import { THEMES, THEME_IDS } from "@/shared/design/generated/tokens";
import { themes } from "@/shared/design/source/themes.mjs";
import { compileAntd, compileShapeVars } from "@/shared/design/source/theme-compile.mjs";
import { CONTRAST_PAIRS, contrastRatio } from "@/shared/design/source/theme-validate.mjs";

// A label or text on a solid fill needs text contrast. An icon-only glyph on a
// fill needs non-text contrast (WCAG 1.4.11), the same 3:1 the star icon pair uses.
const TEXT_MIN = 4.5;
const GLYPH_MIN = 3;

/** Every solid fill the kit draws text or a glyph on, with the role that sits on it. */
const FILL_FOREGROUNDS = [
  { fill: "success", foreground: "successForeground", min: TEXT_MIN },
  { fill: "danger", foreground: "dangerForeground", min: TEXT_MIN },
  { fill: "teal", foreground: "tealForeground", min: TEXT_MIN },
  { fill: "violet", foreground: "violetForeground", min: TEXT_MIN },
  { fill: "rose", foreground: "roseForeground", min: GLYPH_MIN },
  { fill: "star", foreground: "starForeground", min: GLYPH_MIN },
  { fill: "textMuted", foreground: "textMutedForeground", min: GLYPH_MIN },
] as const;

/** Status roles used as text on the canvas, the card and their own soft tint. */
const STATUS_TEXT = ["success", "danger", "warning", "info", "violet"] as const;

type AntdConfig = { components: Record<string, Record<string, unknown>> };

function builtin(id: string) {
  const theme = themes.find(entry => entry.id === id);
  if (!theme) throw new Error(`${id} is not a built-in theme`);
  return theme;
}

function modesOf(id: string): Array<[string, Record<string, string>]> {
  const theme = THEMES[id as keyof typeof THEMES];
  const modes: Array<[string, Record<string, string>]> = [["light", theme.roles]];
  if (theme.dark) modes.push(["dark", theme.dark.roles]);
  return modes;
}

describe("foreground roles for solid fills", () => {
  for (const id of THEME_IDS) {
    for (const [mode, roles] of modesOf(id)) {
      it(`${id} ${mode}: every solid fill has a foreground role`, () => {
        for (const { foreground } of FILL_FOREGROUNDS) {
          expect(roles[foreground], `${id} ${mode} ${foreground}`).toMatch(/^#|^rgb|^oklch/);
        }
      });

      it(`${id} ${mode}: each foreground clears its fill at its minimum`, () => {
        for (const { fill, foreground, min } of FILL_FOREGROUNDS) {
          const ratio = contrastRatio(roles[foreground], roles[fill]);
          expect(ratio, `${id} ${mode} ${foreground} on ${fill}`).toBeGreaterThanOrEqual(min);
        }
      });

      it(`${id} ${mode}: status text clears 4.5:1 on canvas, card and its soft tint`, () => {
        for (const status of STATUS_TEXT) {
          for (const background of ["canvas", "surface", `${status}Soft`]) {
            const ratio = contrastRatio(roles[status], roles[background]);
            expect(ratio, `${id} ${mode} ${status} on ${background}`).toBeGreaterThanOrEqual(TEXT_MIN);
          }
        }
      });
    }
  }

  it("the validator enforces every foreground and status pair", () => {
    for (const { fill, foreground, min } of FILL_FOREGROUNDS) {
      expect(CONTRAST_PAIRS).toContainEqual(expect.objectContaining({ fg: foreground, bg: fill, min }));
    }
    for (const status of STATUS_TEXT) {
      for (const background of ["canvas", "surface", `${status}Soft`]) {
        expect(CONTRAST_PAIRS).toContainEqual(
          expect.objectContaining({ fg: status, bg: background, min: TEXT_MIN }),
        );
      }
    }
  });

  it("MyTutorOS and High contrast keep white fill foregrounds in light mode", () => {
    for (const id of ["mytutor", "mytutor-contrast"] as const) {
      for (const { foreground } of FILL_FOREGROUNDS) {
        expect(THEMES[id].roles[foreground], `${id} ${foreground}`).toBe("#ffffff");
      }
    }
  });
});

describe("filled control edge", () => {
  it("Pop sets the filled-control edge to its ink border", () => {
    expect(compileShapeVars(builtin("pop") as never)["--color-border-control-filled"]).toBe(
      "var(--color-ink)",
    );
  });

  it("every theme declares the filled edge; unset themes say initial so the var() fallback applies", () => {
    for (const id of ["mytutor", "mytutor-contrast", "friendly"]) {
      expect(compileShapeVars(builtin(id) as never)["--color-border-control-filled"], id).toBe("initial");
    }
  });
});

describe("antd solid labels", () => {
  it("MyTutorOS light keeps antd's white labels, so no key is emitted", () => {
    const config = compileAntd(builtin("mytutor") as never, "light") as AntdConfig;
    expect(config.components.Radio.buttonSolidCheckedColor).toBeUndefined();
    expect(config.components.Button.dangerColor).toBeUndefined();
  });

  it("Pop light sets the solid radio label to its brand foreground", () => {
    const config = compileAntd(builtin("pop") as never, "light") as AntdConfig;
    expect(config.components.Radio.buttonSolidCheckedColor).toBe("#060606");
  });

  it("Pop dark sets danger button labels and the solid radio label to dark foregrounds", () => {
    const pop = builtin("pop");
    const config = compileAntd(pop as never, "dark") as AntdConfig;
    expect(config.components.Button.dangerColor).toBe(pop.dark!.roles.dangerForeground);
    expect(config.components.Radio.buttonSolidCheckedColor).toBe(pop.dark!.roles.brandForeground);
  });
});
