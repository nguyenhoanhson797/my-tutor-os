import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SCALE_DEFAULTS } from "@/shared/design/source/theme-format.mjs";
import { compileAntd, compileScaleVars, compileShapeVars } from "@/shared/design/source/theme-compile.mjs";
import { themes } from "@/shared/design/source/themes.mjs";
import { validateTheme } from "@/shared/design/source/theme-validate.mjs";
import { cn, THEME_TYPE_UTILITIES } from "@/shared/ui/styles";
import { mytutorBuiltin } from "./fixtures";

function resolve(extra: Record<string, unknown>) {
  const result = validateTheme(
    { schemaVersion: 1, id: "dense-test", label: "Dense", description: "test", extends: "mytutor", ...extra },
    { builtins: { mytutor: mytutorBuiltin() } },
  );
  return result;
}

describe("theme scale: validation", () => {
  it("the stock themes carry the stock scale, so nothing moves", () => {
    for (const theme of themes.filter(({ id }) => id === "mytutor" || id === "mytutor-contrast")) {
      expect(theme.scale, theme.id).toEqual(SCALE_DEFAULTS);
    }
  });

  it("Pop and Friendly carry the mockup density scale", () => {
    const expected = {
      ...SCALE_DEFAULTS,
      control: { ...SCALE_DEFAULTS.control, height: 40, heightSm: 36, heightLg: 48, paddingX: 16 },
      pad: { card: 20, cardLg: 32, panel: 24, page: 20 },
      gap: { stack: 16, section: 20 },
    };
    for (const id of ["pop", "friendly"]) {
      expect(themes.find((theme) => theme.id === id)?.scale, id).toEqual(expected);
    }
  });

  it("a partial scale overrides only the keys it names and inherits the rest", () => {
    const result = resolve({ scale: { spaceUnit: 5, control: { height: 40 }, pad: { card: 20 } } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.theme.scale.spaceUnit).toBe(5);
    expect(result.theme.scale.control).toEqual({ ...SCALE_DEFAULTS.control, height: 40 });
    expect(result.theme.scale.pad).toEqual({ ...SCALE_DEFAULTS.pad, card: 20 });
    expect(result.theme.scale.gap).toEqual(SCALE_DEFAULTS.gap);
  });

  it("rejects unknown keys, non-numbers, out-of-bounds values and misordered control heights", () => {
    const bad = (scale: unknown) => {
      const result = resolve({ scale });
      return result.ok ? [] : result.errors;
    };
    expect(bad({ margin: 4 })).toContain("scale.margin: unknown key");
    expect(bad({ control: { colour: 1 } })).toContain("scale.control.colour: unknown key");
    expect(bad({ spaceUnit: "4" }).join(" ")).toMatch(/scale\.spaceUnit/);
    expect(bad({ spaceUnit: 12 }).join(" ")).toMatch(/scale\.spaceUnit/);
    expect(bad({ pad: { card: -1 } }).join(" ")).toMatch(/scale\.pad\.card/);
    expect(bad({ type: { headingWeight: 1200 } }).join(" ")).toMatch(/scale\.type\.headingWeight/);
    expect(bad({ control: { height: 30, heightSm: 40 } })).toContain(
      "scale.control: heightSm <= height <= heightLg is required",
    );
    expect(bad("dense")).toContain("scale: must be an object");
  });

  it("nav radius is optional and defaults to the control radius", () => {
    const result = resolve({ shape: { radius: { control: 14 } } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.theme.shape.radius.nav).toBe(10);
    const ownNav = resolve({ shape: { radius: { nav: 32 } } });
    expect(ownNav.ok && ownNav.theme.shape.radius.nav).toBe(32);
  });
});

describe("theme scale: compiled output", () => {
  it("the stock scale compiles to the values the app drew before", () => {
    expect(compileScaleVars({ scale: SCALE_DEFAULTS })).toEqual({
      "--space-unit": "0.25rem",
      "--control-height": "36px",
      "--control-height-sm": "32px",
      "--control-height-lg": "44px",
      "--control-padding-x": "12px",
      "--control-icon-size": "16px",
      "--pad-card": "1rem",
      "--pad-card-lg": "1.5rem",
      "--pad-panel": "1.25rem",
      "--pad-page": "1.5rem",
      "--gap-stack": "0.75rem",
      "--gap-section": "1.5rem",
      "--weight-heading": "700",
      "--weight-strong": "600",
      "--weight-label": "500",
    });
  });

  it("a denser theme changes the variables and the antd seed tokens, and only those", () => {
    const result = resolve({
      scale: { spaceUnit: 5, control: { height: 40, heightLg: 48, paddingX: 16 }, type: { strongWeight: 700 } },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const vars = compileShapeVars(result.theme);
    expect(vars["--space-unit"]).toBe("0.3125rem");
    expect(vars["--control-height"]).toBe("40px");
    expect(vars["--control-padding-x"]).toBe("16px");
    const antd = compileAntd(result.theme, "light");
    expect(antd.token).toMatchObject({
      controlHeight: 40,
      controlHeightLG: 48,
      sizeUnit: 5,
      controlPaddingHorizontal: 16,
      fontWeightStrong: 700,
    });
  });

  it("the stock scale adds no new antd seed tokens", () => {
    const antd = compileAntd(themes[1], "light");
    expect(antd.token).not.toHaveProperty("sizeUnit");
    expect(antd.token).not.toHaveProperty("controlPaddingHorizontal");
    expect(antd.token).not.toHaveProperty("fontWeightStrong");
  });

  it("refuses a scale that is not numeric when handed an unvalidated theme", () => {
    expect(() => compileScaleVars({ scale: { ...SCALE_DEFAULTS, spaceUnit: "4" } })).toThrow(TypeError);
    expect(() => compileScaleVars({ scale: { ...SCALE_DEFAULTS, spaceUnit: Number.NaN } })).toThrow(TypeError);
  });
});

// The generated file is what Tailwind reads; `tokens:check` keeps it equal to the source.
const generated = createRequire(path.join(process.cwd(), "package.json"))(
  "./shared/design/generated/tailwind-theme.cjs",
);

describe("theme scale: Tailwind theme", () => {
  it("scales padding, margin, gap and space steps with --space-unit, and nothing else", () => {
    for (const group of ["padding", "margin", "gap", "space"]) {
      expect(generated[group]["4"], group).toBe("calc(var(--space-unit) * 4)");
      expect(generated[group]["0.5"], group).toBe("calc(var(--space-unit) * 0.5)");
    }
    for (const group of ["width", "height", "inset", "translate", "maxWidth"]) {
      expect(JSON.stringify(generated[group] ?? {}), group).not.toContain("--space-unit");
    }
  });

  it("exposes the semantic tokens as utilities", () => {
    expect(generated.padding).toMatchObject({
      card: "var(--pad-card)",
      "card-lg": "var(--pad-card-lg)",
      panel: "var(--pad-panel)",
      page: "var(--pad-page)",
      control: "var(--control-padding-x)",
    });
    expect(generated.gap).toMatchObject({ stack: "var(--gap-stack)", section: "var(--gap-section)" });
    expect(generated.height).toMatchObject({ control: "var(--control-height)", "control-sm": "var(--control-height-sm)" });
    expect(generated.borderRadius.nav).toBe("var(--radius-nav)");
  });

  it("typography roles bundle size, line, tracking and a theme weight", () => {
    expect(generated.fontSize["heading-1"]).toEqual([
      "var(--text-4xl)",
      { lineHeight: "var(--text-4xl-line)", letterSpacing: "var(--text-4xl-tracking)", fontWeight: "var(--weight-heading)" },
    ]);
    expect(generated.fontSize.body[1].fontWeight).toBe("var(--weight-regular)");
    expect(generated.fontSize.label[1].fontWeight).toBe("var(--weight-label)");
  });

  it("maps display and heading roles to the mockup scale", () => {
    expect(generated.fontSize.display[0]).toBe("var(--text-5xl)");
    expect(generated.fontSize["heading-1"][0]).toBe("var(--text-4xl)");
    expect(generated.fontSize["heading-2"][0]).toBe("var(--text-3xl)");
    expect(generated.fontSize["heading-3"][0]).toBe("var(--text-2xl)");
    expect(generated.fontSize["heading-4"][0]).toBe("var(--text-lg)");
  });

  it("every scale step reads its var and has a size-only twin, so no step is a literal", () => {
    // `caption` is also a role (with a weight), and the role replaces the step of that name.
    for (const step of THEME_TYPE_UTILITIES.steps.filter((name) => name !== "caption")) {
      expect(generated.fontSize[step], step).toEqual([
        `var(--text-${step})`,
        { lineHeight: `var(--text-${step}-line)`, letterSpacing: `var(--text-${step}-tracking)` },
      ]);
      expect(generated.fontSize[`size-${step}`], step).toBe(`var(--text-${step})`);
    }
    expect(generated.fontSize.compact[0]).toBe("var(--text-compact)");
  });

  it("weights come from the theme", () => {
    expect(generated.fontWeight).toEqual({
      heading: "var(--weight-heading)",
      strong: "var(--weight-strong)",
      label: "var(--weight-label)",
    });
  });
});

describe("cn and the theme's type utilities", () => {
  it("knows every size step, role and weight the generator emits", () => {
    const sizeKeys = Object.keys(generated.fontSize);
    const known = [
      ...THEME_TYPE_UTILITIES.steps,
      ...THEME_TYPE_UTILITIES.steps.map((step) => `size-${step}`),
      ...THEME_TYPE_UTILITIES.roles,
    ];
    expect(sizeKeys.filter((key) => !known.includes(key))).toEqual([]);
    expect(known.filter((key) => !sizeKeys.includes(key))).toEqual([]);
    expect(Object.keys(generated.fontWeight).sort()).toEqual([...THEME_TYPE_UTILITIES.weights].sort());
  });

  it("keeps a size or role next to a text colour, whichever comes last", () => {
    expect(cn("text-size-sm", "text-muted-foreground")).toBe("text-size-sm text-muted-foreground");
    expect(cn("text-muted-foreground", "text-size-sm")).toBe("text-muted-foreground text-size-sm");
    expect(cn("text-heading-1", "text-foreground")).toBe("text-heading-1 text-foreground");
  });

  it("lets a later size, role or weight replace an earlier one", () => {
    expect(cn("text-size-sm", "text-size-compact")).toBe("text-size-compact");
    expect(cn("text-sm", "text-size-compact")).toBe("text-size-compact");
    expect(cn("font-label", "font-strong")).toBe("font-strong");
    expect(cn("font-medium", "font-label")).toBe("font-label");
  });

  it("never drops a font family for a weight", () => {
    expect(cn("font-mono", "font-label")).toBe("font-mono font-label");
  });

  it("registers every spacing, radius and shadow name the generator adds", () => {
    const named = (scale: Record<string, string>) => Object.keys(scale).filter((key) => !/^[\d.]+$/.test(key));
    const spacing = new Set(
      ["padding", "margin", "gap", "height", "width"].flatMap((group) => named(generated[group])),
    );
    expect([...spacing].sort()).toEqual([...THEME_TYPE_UTILITIES.spacing].sort());
    const tailwindRadii = ["xs", "sm", "DEFAULT", "md", "lg", "xl", "2xl", "full"];
    expect(named(generated.borderRadius).filter((key) => !tailwindRadii.includes(key)).sort()).toEqual(
      [...THEME_TYPE_UTILITIES.radius].sort(),
    );
    expect(named(generated.boxShadow).sort()).toEqual([...THEME_TYPE_UTILITIES.shadow].sort());
  });

  it("lets a later token utility replace an earlier Tailwind one, and the reverse", () => {
    expect(cn("h-9", "h-control")).toBe("h-control");
    expect(cn("h-control", "h-8")).toBe("h-8");
    expect(cn("min-h-10", "min-h-control")).toBe("min-h-control");
    expect(cn("p-4", "p-card")).toBe("p-card");
    expect(cn("gap-4", "gap-section")).toBe("gap-section");
    expect(cn("rounded-md", "rounded-control")).toBe("rounded-control");
    expect(cn("rounded-control", "rounded-full")).toBe("rounded-full");
    expect(cn("shadow-md", "shadow-control")).toBe("shadow-control");
  });
});
