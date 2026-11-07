import { describe, expect, it } from "vitest";
import {
  contrastRatio,
  parseColor,
  validateTheme,
} from "@/shared/design/source/theme-validate.mjs";
import { mytutorBuiltin } from "./fixtures";

const builtins = () => ({ mytutor: mytutorBuiltin() });

function minimal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: "test-theme",
    label: "T",
    description: "d",
    extends: "mytutor",
    ...overrides,
  };
}

function expectRejected(input: unknown, pathFragment: string) {
  const result = validateTheme(input, { builtins: builtins() });
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.errors.some(error => error.includes(pathFragment))).toBe(true);
}

describe("parseColor", () => {
  it.each([
    "#fff",
    "#7c3aed",
    "#7c3aedcc",
    "rgba(15, 23, 42, 0.45)",
    "rgb(15, 23, 42)",
    "oklch(0.55 0.2 275)",
    "oklch(55% 0.2 275 / 0.5)",
  ])("accepts %s", value => {
    expect(parseColor(value)).not.toBeNull();
  });

  it.each([
    "red",
    "url(x)",
    "#ggg",
    "rgb(1,2)",
    "oklch(1 2 3); }",
    "\\75 rl(a)",
    "var(--x)",
  ])("rejects %s", value => {
    expect(parseColor(value)).toBeNull();
  });

  it("parses hex, rgba and oklch channels", () => {
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("#7c3aed")).toMatchObject({ r: 124, g: 58, b: 237, a: 1 });
    expect(parseColor("rgba(15, 23, 42, 0.45)")).toMatchObject({ r: 15, g: 23, b: 42, a: 0.45 });
  });

  it("converts oklch to sRGB", () => {
    const white = parseColor("oklch(1 0 0)");
    expect(white?.r).toBeCloseTo(255, 0);
    expect(white?.g).toBeCloseTo(255, 0);
    expect(white?.b).toBeCloseTo(255, 0);
    const black = parseColor("oklch(0 0 0)");
    expect(black?.r).toBeCloseTo(0, 0);
    expect(black?.g).toBeCloseTo(0, 0);
    expect(black?.b).toBeCloseTo(0, 0);
  });
});

describe("contrastRatio", () => {
  it("returns 21 for black on white", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
  });

  it("is above 4.5 for brand on white", () => {
    expect(contrastRatio("#7c3aed", "#ffffff")).toBeGreaterThan(4.5);
  });

  it("composites alpha over the background", () => {
    expect(contrastRatio("rgba(0, 0, 0, 0)", "#ffffff")).toBeCloseTo(1, 1);
    expect(contrastRatio("oklch(0 0 0)", "#ffffff")).toBeCloseTo(21, 0);
  });
});

describe("validateTheme", () => {
  it("accepts a minimal theme and inherits the base roles", () => {
    const result = validateTheme(
      minimal({ roles: { brand: "#5b21b6" } }),
      { builtins: builtins() },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.theme.roles.canvas).toBe(builtins().mytutor.roles.canvas);
    expect(result.theme.roles.brand).toBe("#5b21b6");
    expect(result.theme.schemaVersion).toBe(1);
    expect(result.theme.dark).toBeNull();
  });

  it("accepts oklch colours and a dark mode override", () => {
    const result = validateTheme(
      minimal({
        roles: { brand: "oklch(40% 0.2 275)" },
        dark: {
          roles: {
            canvas: "#0b1220",
            surface: "#111827",
            text: "#f8fafc",
            textMuted: "#cbd5e1",
            textSubtle: "#cbd5e1",
            brandText: "#c4b5fd",
          },
        },
      }),
      { builtins: builtins() },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.theme.roles.brand).toBe("oklch(40% 0.2 275)");
    expect(result.theme.dark?.roles.canvas).toBe("#0b1220");
    expect(result.theme.dark?.roles.text).toBe("#f8fafc");
  });

  it("rejects an unknown top-level key", () => {
    expectRejected(minimal({ css: "body{}" }), "css");
  });

  it("rejects a non-colour role value", () => {
    expectRejected(minimal({ roles: { brand: "url(https://x)" } }), "roles.brand");
  });

  it("rejects a radius outside its bounds", () => {
    expectRejected(minimal({ shape: { radius: { card: 999 } } }), "shape.radius.card");
  });

  it("rejects a radius given as a string", () => {
    expectRejected(minimal({ shape: { radius: { card: "16px" } } }), "shape.radius.card");
  });

  it("rejects a font outside the allow-list", () => {
    expectRejected(minimal({ fonts: { body: "Comic Sans MS" } }), "fonts.body");
  });

  it("rejects an id with spaces or capitals", () => {
    expectRejected(minimal({ id: "Bad Id" }), "id");
  });

  it("rejects a reserved id", () => {
    const result = validateTheme(minimal({ id: "pop" }), {
      builtins: builtins(),
      reservedIds: ["pop"],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some(error => error.startsWith("id"))).toBe(true);
  });

  it("rejects a built-in id reused as a custom id", () => {
    expectRejected(minimal({ id: "mytutor" }), "id");
  });

  it("rejects extends naming an unknown theme", () => {
    expectRejected(minimal({ extends: "not-a-theme" }), "extends");
  });

  it("rejects a __proto__ key in roles", () => {
    const input = JSON.parse(
      '{"schemaVersion":1,"id":"test-theme","label":"T","description":"d","extends":"mytutor","roles":{"__proto__":"#ffffff"}}',
    );
    expectRejected(input, "roles.__proto__");
  });

  it("rejects an unsupported schemaVersion", () => {
    expectRejected(minimal({ schemaVersion: 2 }), "schemaVersion");
  });

  it("rejects a shadow layer with both role and color", () => {
    expectRejected(
      minimal({
        shape: {
          shadow: {
            card: [{ x: 0, y: 1, blur: 2, role: "text", color: "#000000" }],
          },
        },
      }),
      "shape.shadow.card",
    );
  });

  it("rejects an unknown page pattern kind", () => {
    expectRejected(
      minimal({ shape: { pagePattern: { kind: "image" } } }),
      "shape.pagePattern.kind",
    );
  });

  it("rejects body text with 2:1 contrast on canvas", () => {
    const result = validateTheme(minimal({ roles: { text: "#b0b0b0" } }), {
      builtins: builtins(),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join("\n")).toContain("body text on canvas");
  });

  it("rejects a dark mode that fails contrast", () => {
    const result = validateTheme(
      minimal({ dark: { roles: { canvas: "#ffffff", text: "#fefefe" } } }),
      { builtins: builtins() },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join("\n")).toContain("dark");
  });
});
