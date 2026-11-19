import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  NO_SHADOW,
  assertSafeCss,
  compileAntd,
  compileModeVars,
  compileShapeVars,
  compileTheme,
  formatShadow,
  themeCss,
} from "@/shared/design/source/theme-compile.mjs";
import { shadows } from "@/shared/design/source/primitives.mjs";
import { themes } from "@/shared/design/source/themes.mjs";
import { validateTheme } from "@/shared/design/source/theme-validate.mjs";
import { mytutorBuiltin } from "./fixtures";

const CARD_SHADOW =
  "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)";
const GENERATED_CSS = fs.readFileSync(
  path.join(process.cwd(), "shared/design/generated/tokens.css"),
  "utf8",
);

function darkTheme() {
  const base = mytutorBuiltin();
  return {
    ...base,
    id: "night-theme",
    dark: {
      roles: { ...base.roles, canvas: "#0b1220", surface: "#111827", text: "#f8fafc" },
      gradients: base.gradients,
    },
  };
}

function gridTheme() {
  const base = mytutorBuiltin();
  return {
    ...base,
    shape: {
      ...base.shape,
      pagePattern: { kind: "grid" as const, role: "tealSoft", opacity: 0.4, size: 100 },
    },
  };
}

describe("formatShadow", () => {
  it("reproduces the current card shadow exactly", () => {
    const layers = [
      { x: 0, y: 1, blur: 2, spread: 0, color: "rgba(15, 23, 42, 0.06)" },
      { x: 0, y: 8, blur: 20, spread: -12, color: "rgba(15, 23, 42, 0.18)" },
    ];
    expect(formatShadow(layers, layer => layer.color ?? "")).toBe(CARD_SHADOW);
  });

  it("returns an invisible zero shadow, not the bare keyword none, for no layers", () => {
    expect(NO_SHADOW).toBe("0 0 #0000");
    expect(formatShadow([], () => "")).toBe("0 0 #0000");
  });
});

/** Splits a box-shadow list on its top-level commas (colours here never contain commas at depth 0). */
function shadowLayers(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(value.slice(start).trim());
  return parts;
}

/** Tailwind v3 composes a shadow utility with a ring as this box-shadow list. */
function ringComposition(shadow: string): string {
  return `var(--tw-ring-offset-shadow, 0 0 #0000), var(--tw-ring-shadow, 0 0 #0000), ${shadow}`;
}

describe("generated shadows are valid box-shadow layers (task 12e)", () => {
  const SHADOW_KEYS = [
    "--shadow-control",
    "--shadow-control-hover",
    "--shadow-control-active",
    "--shadow-card",
    "--shadow-raised",
    "--shadow-popover",
    "--shadow-filled",
    "--shadow-field",
  ];

  it("no shadow variable a built-in theme compiles to is the bare keyword none", () => {
    for (const theme of themes) {
      const vars = compileShapeVars(theme as never);
      for (const key of SHADOW_KEYS) {
        expect(vars[key], `${theme.id} ${key}`).not.toBe("none");
        expect(shadowLayers(vars[key]).every(layer => layer !== "none"), `${theme.id} ${key}`).toBe(true);
      }
    }
  });

  // The failure this pins: every field in every theme wearing its button's hard shadow at rest.
  it("only Pop rests its fields flatter than its buttons; every other built-in uses its control shadow", () => {
    for (const theme of themes) {
      const vars = compileShapeVars(theme as never);
      if (theme.id === "pop") {
        expect(vars["--shadow-field"]).toBe("0 0 #0000");
        expect(vars["--shadow-control"]).not.toBe("0 0 #0000");
      } else {
        expect(vars["--shadow-field"], `${theme.id} field shadow`).toBe(vars["--shadow-control"]);
      }
    }
  });

  it("no emitted --shadow-* in tokens.css is the bare keyword none", () => {
    expect(GENERATED_CSS).not.toMatch(/--shadow-[a-z-]+:\s*none;/);
  });

  it("the Tailwind boxShadow map has no bare none value", () => {
    const text = fs.readFileSync(path.join(process.cwd(), "shared/design/generated/tailwind-theme.cjs"), "utf8");
    const json = JSON.parse(text.slice(text.indexOf("module.exports = ") + "module.exports = ".length).replace(/;\s*$/, ""));
    const values = Object.values(json.boxShadow as Record<string, string>);
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) expect(value).not.toBe("none");
  });

  it("the composed MyTutorOS and Pop kit button shadow is a valid list that keeps the ring", () => {
    for (const id of ["mytutor", "pop", "mytutor-contrast", "friendly"]) {
      const theme = themes.find(t => t.id === id);
      expect(theme, id).toBeDefined();
      const vars = compileShapeVars(theme as never);
      const layers = shadowLayers(vars["--shadow-control"]);
      const composed = shadowLayers(ringComposition(vars["--shadow-control"]));
      // Two ring layers (offset, ring) plus the control's own layers.
      expect(composed, id).toHaveLength(2 + layers.length);
      expect(composed.filter(layer => layer === "none"), id).toEqual([]);
    }
  });

  it("the primitive --shadow-none is a zero shadow too", () => {
    expect(shadows.none).toBe("0 0 #0000");
    expect(GENERATED_CSS).toContain("--shadow-none: 0 0 #0000;");
  });
});

describe("select focus halo per mode (task 12e, S-2)", () => {
  // Solid where the control edge already equals the focus ring in that mode (the edge cannot show
  // focus); the soft 28 percent halo where the edge changes colour on focus.
  const EXPECTED: Record<string, { light: string; dark: string }> = {
    pop: { light: "0 0 0 3px var(--color-focus-ring)", dark: "0 0 0 3px var(--color-focus-ring)" },
    mytutor: { light: "var(--shadow-focus)", dark: "var(--shadow-focus)" },
    friendly: { light: "var(--shadow-focus)", dark: "var(--shadow-focus)" },
    "mytutor-contrast": { light: "var(--shadow-focus)", dark: "var(--shadow-focus)" },
  };

  for (const [id, modes] of Object.entries(EXPECTED)) {
    it(`${id}: light and dark select halos`, () => {
      const theme = themes.find(t => t.id === id);
      expect(theme, id).toBeDefined();
      expect(compileModeVars(theme as never, "light")["--shadow-focus-select"], `${id} light`).toBe(modes.light);
      expect(compileModeVars(theme as never, "dark")["--shadow-focus-select"], `${id} dark`).toBe(modes.dark);
    });
  }

  it("Pop's solid halo is its focus ring colour, which equals its ink edge in both modes", () => {
    const pop = themes.find(t => t.id === "pop");
    expect(compileModeVars(pop as never, "light")["--color-focus-ring"]).toBe("#060606");
    expect(compileModeVars(pop as never, "dark")["--color-focus-ring"]).toBe("#f2f2f2");
  });

  it("every built-in mode emits a select halo (no mode is left without the variable)", () => {
    for (const theme of themes) {
      for (const mode of theme.dark ? ["light", "dark"] : ["light"]) {
        expect(compileModeVars(theme as never, mode as never)["--shadow-focus-select"], `${theme.id} ${mode}`).toMatch(
          /^(0 0 0 3px var\(--color-focus-ring\)|var\(--shadow-focus\))$/,
        );
      }
    }
  });
});

describe("page pattern declares both axes (task 12e)", () => {
  it("the Tailwind bg-pattern size names both axes, so the grid is square on both layers", () => {
    const text = fs.readFileSync(path.join(process.cwd(), "shared/design/generated/tailwind-theme.cjs"), "utf8");
    const json = JSON.parse(text.slice(text.indexOf("module.exports = ") + "module.exports = ".length).replace(/;\s*$/, ""));
    expect(json.backgroundSize.pattern).toBe("var(--page-pattern-size) var(--page-pattern-size)");
  });

  it("a grid emits two gradient layers and a dots pattern one layer, both sized by one length", () => {
    const grid = compileShapeVars(gridTheme() as never);
    expect(grid["--page-pattern"].match(/linear-gradient\(/g)).toHaveLength(2);
    expect(grid["--page-pattern-size"]).toBe("100px");
    const dotsBase = mytutorBuiltin();
    const dots = compileShapeVars({
      ...dotsBase,
      shape: { ...dotsBase.shape, pagePattern: { kind: "dots" as const, role: "tealSoft", opacity: 0.4, size: 24 } },
    } as never);
    expect(dots["--page-pattern"].startsWith("radial-gradient(")).toBe(true);
    expect(dots["--page-pattern-size"]).toBe("24px");
  });

  it("themes without a pattern keep the keyword none, with size 0", () => {
    for (const id of ["friendly", "mytutor", "mytutor-contrast"]) {
      const theme = themes.find(t => t.id === id);
      const vars = compileShapeVars(theme as never);
      expect(vars["--page-pattern"], id).toBe("none");
      expect(vars["--page-pattern-size"], id).toBe("0");
    }
  });

  it("Pop's grid is tealSoft at 21 percent, not 40 (visibility matched to the mockup)", () => {
    const pop = themes.find(t => t.id === "pop");
    expect(compileShapeVars(pop as never)["--page-pattern"]).toContain("var(--color-teal-soft) 21%");
  });
});

describe("compileShapeVars", () => {
  it("builds a grid page pattern from a role and opacity", () => {
    const vars = compileShapeVars(gridTheme() as never);
    expect(vars["--page-pattern"].startsWith(
      "linear-gradient(color-mix(in srgb, var(--color-teal-soft) 40%, transparent) 1px",
    )).toBe(true);
    expect(vars["--page-pattern-size"]).toBe("100px");
  });

  it("maps fonts to the allow-listed variables with fallbacks", () => {
    const vars = compileShapeVars(mytutorBuiltin());
    expect(vars["--font-display"]).toBe("var(--font-bricolage), system-ui, sans-serif");
    expect(vars["--font-body"]).toBe("var(--font-inter), system-ui, sans-serif");
    expect(vars["--font-reading"]).toBe("var(--font-lora), serif");
    expect(vars["--font-sans"]).toBe("var(--font-body)");
    expect(vars["--font-serif"]).toBe("var(--font-reading)");
  });

  it("gives only the reading slot a serif fallback for Lora", () => {
    const base = mytutorBuiltin();
    const lora = { ...base, fonts: { display: "Lora", body: "Lora", reading: "Lora" } };
    const vars = compileShapeVars(lora as never);
    expect(vars["--font-display"]).toBe("var(--font-lora), system-ui, sans-serif");
    expect(vars["--font-body"]).toBe("var(--font-lora), system-ui, sans-serif");
    expect(vars["--font-reading"]).toBe("var(--font-lora), serif");

    const sansReading = { ...base, fonts: { display: "Inter", body: "Inter", reading: "Inter" } };
    expect(compileShapeVars(sansReading as never)["--font-reading"]).toBe(
      "var(--font-inter), system-ui, sans-serif",
    );
  });

  it("throws for a font outside the allow-list reaching the compiler", () => {
    const base = mytutorBuiltin();
    const hostile = { ...base, fonts: { ...base.fonts, body: "Comic Sans MS" } };
    expect(() => compileShapeVars(hostile as never)).toThrow(TypeError);
  });

  it("emits the card shadow from literal colours", () => {
    expect(compileShapeVars(mytutorBuiltin())["--shadow-card"]).toBe(CARD_SHADOW);
  });
});

describe("themeCss", () => {
  it("opens the default light block with the default selectors", () => {
    const css = themeCss(mytutorBuiltin(), { isDefault: true });
    expect(css.startsWith(':root, :root[data-theme="mytutor"] {')).toBe(true);
    expect(css).not.toContain('[data-mode="dark"]');
  });

  it("adds a dark block only when dark is set", () => {
    const css = themeCss(darkTheme() as never, { isDefault: false });
    expect(css.startsWith(':root[data-theme="night-theme"] {')).toBe(true);
    expect(css).toContain(':root[data-theme="night-theme"][data-mode="dark"] {');
    expect(css).toContain("color-scheme: dark;");
  });

  it("prefixes the default dark block with the unthemed selector", () => {
    const css = themeCss(darkTheme() as never, { isDefault: true });
    expect(css).toContain(
      ':root[data-mode="dark"]:not([data-theme]), :root[data-theme="night-theme"][data-mode="dark"] {',
    );
  });

  it("never emits url(, @import, ;} or </style", () => {
    for (const css of [
      themeCss(mytutorBuiltin(), { isDefault: true }),
      themeCss(darkTheme() as never, { isDefault: true }),
      themeCss(gridTheme() as never, { isDefault: false }),
    ]) {
      for (const forbidden of ["url(", "@import", ";}", "</style"]) {
        expect(css).not.toContain(forbidden);
      }
    }
  });

  it("emits CSS for a validated theme", () => {
    const result = validateTheme(
      { schemaVersion: 1, id: "test-theme", label: "T", description: "d", extends: "mytutor", roles: { brand: "#5b21b6" } },
      { builtins: { mytutor: mytutorBuiltin() } },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(themeCss(result.theme, { isDefault: false })).toContain("--color-brand: #5b21b6;");
  });
});

describe("assertSafeCss", () => {
  it.each([
    "a{b:url(x)}",
    "@import 'x.css';",
    "@IMPORT 'x.css';",
    "a{b:c;}",
    "a{b:c</style>",
    "a{b:c</STYLE>",
    "a{width:expression(alert(1))}",
    "a{width:EXPRESSION(alert(1))}",
    "a{background:javascript:alert(1)}",
    "a{background:JavaScript:alert(1)}",
    "a{-moz-binding:url(x.xml)}",
    "a{-MOZ-BINDING:none}",
    "a{behavior:url(x.htc)}",
    "a{Behavior: x}",
  ])("throws for forbidden output %s", css => {
    expect(() => assertSafeCss(css)).toThrow(TypeError);
  });

  it("accepts ordinary declarations", () => {
    expect(() => assertSafeCss(":root {\n  --color-brand: #5b21b6;\n}")).not.toThrow();
  });

  it("refuses a theme id that would break out of the selector", () => {
    const hostile = { ...mytutorBuiltin(), id: 'a"}body{color:red}:root{' };
    expect(() => themeCss(hostile as never, { isDefault: false })).toThrow(TypeError);
  });
});

describe("compileTheme and compileAntd", () => {
  it("reports the colour scheme for each mode", () => {
    expect(compileTheme(darkTheme() as never, "dark").colorScheme).toBe("dark");
    expect(compileTheme(mytutorBuiltin(), "light").colorScheme).toBe("light");
  });

  it("maps radii from the shape roles", () => {
    const antd = compileAntd(mytutorBuiltin(), "light") as {
      token: Record<string, unknown>;
      components: Record<string, Record<string, unknown>>;
    };
    expect(antd.token.borderRadius).toBe(10);
    expect(antd.token.borderRadiusLG).toBe(16);
    expect(antd.token.borderRadiusSM).toBe(8);
    expect(antd.token.boxShadow).toBe(CARD_SHADOW);
    expect(antd.token.fontFamily).toBe("var(--font-body), system-ui, sans-serif");
    expect(antd.components.Card?.borderRadiusLG).toBe(16);
    expect(antd.components.Button?.borderRadiusLG).toBe(12);
    expect(antd).not.toHaveProperty("algorithm");
  });

  it("resolves shadows to concrete colours for the dark mode", () => {
    const base = mytutorBuiltin();
    const theme = {
      ...darkTheme(),
      shape: {
        ...base.shape,
        shadow: {
          ...base.shape.shadow,
          card: [{ x: 0, y: 1, blur: 2, spread: 0, role: "surface", opacity: 0.5 }],
        },
      },
    };
    const antd = compileAntd(theme as never, "dark") as { token: Record<string, unknown> };
    expect(antd.token.boxShadow).toBe("0 1px 2px rgba(17, 24, 39, 0.5)");
  });

  it("sizes the large antd radii from each theme's own shape", () => {
    for (const theme of themes) {
      const antd = compileAntd(theme as never, "light") as {
        components: Record<string, Record<string, unknown>>;
      };
      const expected = (theme.shape.radius.chip + theme.shape.radius.card) / 2;
      expect(antd.components.Button?.borderRadiusLG, theme.id).toBe(expected);
      expect(antd.components.Table?.borderRadius, theme.id).toBe(expected);
      expect(antd.components.Alert?.borderRadiusLG, theme.id).toBe(expected);
    }
  });
});
