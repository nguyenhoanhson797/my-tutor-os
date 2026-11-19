import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { themes } from "@/shared/design/source/themes.mjs";
import { ROLE_NAMES } from "@/shared/design/source/theme-format.mjs";
import {
  CONTRAST_PAIRS,
  contrastRatio,
  gradientSamples,
  parseColor,
  validateTheme,
} from "@/shared/design/source/theme-validate.mjs";
import { mytutorBuiltin } from "./fixtures";

const builtins = () => ({ mytutor: mytutorBuiltin() });

/** The checked-in built-in JSON for `id`, read fresh so tests can break a copy. */
function builtinSource(id: string): Record<string, any> {
  return JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "shared", "design", "themes", `${id}.theme.json`), "utf8"),
  );
}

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
    "rgb(\u00a01, 2, 3)",
    "rgb(1,\u20092, 3)",
    "rgb(1, 2, 3)\u00a0",
    "oklch(0.9\u00a00.1 120)",
    "oklch(0.9 0.1 " + "9".repeat(400) + ")",
    "oklch(" + "9".repeat(400) + " 0 0)",
    "oklch(0.5 0.1 0 / " + "9".repeat(400) + ")",
    "rgb(" + "9".repeat(400) + ", 0, 0)",
  ])("rejects %s", value => {
    expect(parseColor(value)).toBeNull();
  });

  it("never returns non-finite channels", () => {
    for (const value of ["oklch(0.9 0.1 " + "9".repeat(400) + ")", "oklch(0.5 0.1 " + "9".repeat(400) + " / 0.5)"]) {
      expect(parseColor(value)).toBeNull();
    }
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

  it("throws instead of returning NaN for an overflowing hue", () => {
    expect(() => contrastRatio("oklch(0.9 0.1 " + "9".repeat(400) + ")", "#ffffff")).toThrow(TypeError);
  });

  it("composites alpha over the background", () => {
    expect(contrastRatio("rgba(0, 0, 0, 0)", "#ffffff")).toBeCloseTo(1, 1);
    expect(contrastRatio("oklch(0 0 0)", "#ffffff")).toBeCloseTo(21, 0);
  });
});

describe("text on the tints the shell uses is gated", () => {
  // Shell uses: text-muted-foreground and text-foreground on bg-accent (brandSoft),
  // bg-secondary (surfaceSubtle) and bg-muted (surfaceMuted).
  it.each([
    ["textMuted", "brandSoft"],
    ["text", "brandSoft"],
    ["textMuted", "surfaceSubtle"],
    ["textMuted", "surfaceMuted"],
    ["text", "surfaceSubtle"],
    ["text", "surfaceMuted"],
  ])("%s on %s needs 4.5:1", (fg, bg) => {
    expect(CONTRAST_PAIRS).toContainEqual(expect.objectContaining({ fg, bg, min: 4.5 }));
  });
});

describe("glyph roles are gated at 3:1 on canvas, card and subtle surface", () => {
  const GLYPHS = ["teal", "rose", "violet", "star"];
  const BACKGROUNDS = ["canvas", "surface", "surfaceSubtle"];

  it.each(GLYPHS.flatMap(glyph => BACKGROUNDS.map(bg => [glyph, bg])))(
    "%s on %s has a 3:1 pair",
    (glyph, bg) => {
      expect(CONTRAST_PAIRS).toContainEqual(expect.objectContaining({ fg: glyph, bg, min: 3 }));
    },
  );

  it("rejects a light teal glyph that falls below 3:1 on the page", () => {
    expectRejected(minimal({ roles: { teal: "#fbfffe" } }), "teal glyph on canvas");
  });

  it("rejects a dark rose glyph that falls below 3:1 on the card", () => {
    // The fixture is light-only, so the dark card colour is set here as well.
    expectRejected(
      minimal({ dark: { roles: { surface: "#0f172a", rose: "#0f172a" } } }),
      "dark.roles: rose glyph on card",
    );
  });
});

describe("text on the hero and brand gradients is gated at 4.5:1 at every sampled point", () => {
  const HERO_ROLES = ["heroForeground", "heroMutedForeground", "heroAccent"];

  it.each(HERO_ROLES)("%s is checked against the hero gradient", fg => {
    expect(CONTRAST_PAIRS).toContainEqual(
      expect.objectContaining({ kind: "gradient", fg, gradient: "hero", min: 4.5 }),
    );
  });

  it("brandForeground is checked against the brand gradient", () => {
    expect(CONTRAST_PAIRS).toContainEqual(
      expect.objectContaining({ kind: "gradient", fg: "brandForeground", gradient: "brand", min: 4.5 }),
    );
  });

  it("samples every stop, then nine evenly spaced points in sRGB", () => {
    const two = gradientSamples({
      stops: [
        { color: "#000000", at: 0 },
        { color: "#ffffff", at: 100 },
      ],
    });
    expect(two).toHaveLength(2 + 9);
    // The 50% point is the middle of the sRGB ramp: index 2 + 4 (10%..50%).
    expect(two![2 + 4].r).toBeCloseTo(127.5, 5);

    const three = gradientSamples({
      stops: [
        { color: "#000000", at: 0 },
        { color: "#ffffff", at: 40 },
        { color: "#000000", at: 100 },
      ],
    });
    expect(three).toHaveLength(3 + 9);
  });

  it("rejects a hero title that fails on an intermediate stop, not only the end stops", () => {
    expectRejected(
      minimal({
        roles: { heroForeground: "#0f172a" },
        gradients: {
          hero: {
            angle: 105,
            stops: [
              { color: "#ffffff", at: 0 },
              { color: "#1e1b4b", at: 50 },
              { color: "#ffffff", at: 100 },
            ],
          },
        },
      }),
      "hero title on hero gradient",
    );
  });

  it("rejects a light hero title on the built-in light hero gradient", () => {
    expectRejected(minimal({ roles: { heroForeground: "#ffffff" } }), "roles: hero title on hero gradient");
  });

  it("rejects a brand label that falls below 4.5:1 on the brand gradient", () => {
    expectRejected(
      minimal({
        gradients: {
          brand: {
            angle: 120,
            stops: [
              { color: "#fef3c7", at: 0 },
              { color: "#fde68a", at: 100 },
            ],
          },
        },
      }),
      "label on brand gradient",
    );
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
        // A dark override must carry dark status, fill and soft colours with its canvas:
        // the status-on-canvas pairs reject light status text on a dark canvas. Start
        // from MyTutorOS's own dark set and gradients (the base fixture has no dark set,
        // so the dark gradients must be spelled out), and change only what the assertions check.
        dark: {
          roles: {
            ...themes.find(theme => theme.id === "mytutor")!.dark!.roles,
            canvas: "#0b1220",
            surface: "#111827",
            text: "#f8fafc",
            brandText: "#c4b5fd",
          },
          gradients: themes.find(theme => theme.id === "mytutor")!.dark!.gradients,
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

  it.each(["constructor", "toString", "valueOf", "hasOwnProperty", "prototype", "__proto__"])(
    "rejects the inherited object name %s as an id, with a specific message",
    name => {
      const result = validateTheme(minimal({ id: name }), { builtins: builtins() });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.errors).toEqual([
        `id: "${name}" is an inherited object property name and cannot be a theme id`,
      ]);
    },
  );

  it("accepts an id of exactly 32 characters and rejects one of 33", () => {
    const id32 = "a" + "b".repeat(31);
    const id33 = "a" + "b".repeat(32);
    expect(validateTheme(minimal({ id: id32 }), { builtins: builtins() }).ok).toBe(true);
    const result = validateTheme(minimal({ id: id33 }), { builtins: builtins() });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([
      "id: must be 2 to 32 characters: a-z, 0-9 or hyphen, starting with a letter",
    ]);
  });

  it("rejects a reserved id with the reserved-id message", () => {
    const result = validateTheme(minimal({ id: "pop" }), {
      builtins: builtins(),
      reservedIds: ["pop"],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual(['id: "pop" is reserved']);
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

  it("rejects a dark mode that fails contrast, naming the dark path and pair", () => {
    const result = validateTheme(
      minimal({ dark: { roles: { canvas: "#ffffff", text: "#fefefe" } } }),
      { builtins: builtins() },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toContain("dark.roles: body text on canvas is 1.01:1, needs 4.5:1");
    expect(result.errors.every(error => error.startsWith("dark.roles:"))).toBe(true);
  });

  it("rejects an overflowing hue that would otherwise pass as near-invisible text", () => {
    const result = validateTheme(
      minimal({ roles: { text: "oklch(0.9 0.1 " + "9".repeat(400) + ")" } }),
      { builtins: builtins() },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toContain(
      "roles.text: must be a colour (#rgb, #rrggbb, #rrggbbaa, rgb(), rgba() or oklch())",
    );
  });

  it("rejects a non-ASCII space inside a colour", () => {
    const result = validateTheme(minimal({ roles: { brand: "rgb(\u00a01, 2, 3)" } }), {
      builtins: builtins(),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([
      "roles.brand: must be a colour (#rgb, #rrggbb, #rrggbbaa, rgb(), rgba() or oklch())",
    ]);
  });

  it("reports an unevaluable contrast pair as an error, never a silent pass", () => {
    const base = mytutorBuiltin();
    base.roles.text = "red";
    const result = validateTheme(minimal(), { builtins: { mytutor: base } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toContain(
      "roles: body text on canvas cannot be checked, a colour is not supported",
    );
  });

  it("rejects a theme whose id collides with a built-in", () => {
    const result = validateTheme(minimal({ id: "mytutor" }), { builtins: builtins() });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual(['id: "mytutor" is reserved']);
  });
});

describe("hostile input", () => {
  const reject = (overrides: Record<string, unknown>) =>
    validateTheme(minimal(overrides), { builtins: builtins() });

  it("rejects NaN and Infinity numbers", () => {
    const nan = reject({ shape: { radius: { card: NaN } } });
    expect(nan.ok).toBe(false);
    if (!nan.ok) expect(nan.errors).toEqual(["shape.radius.card: must be a number from 0 to 32"]);

    const infinite = reject({
      shape: { shadow: { card: [{ x: Infinity, y: 0, blur: 0, color: "#000000" }] } },
    });
    expect(infinite.ok).toBe(false);
    if (!infinite.ok) {
      expect(infinite.errors).toEqual(["shape.shadow.card[0].x: must be a number from -16 to 16"]);
    }
  });

  it("rejects arrays where objects are expected", () => {
    const roles = reject({ roles: [] });
    expect(roles.ok).toBe(false);
    if (!roles.ok) expect(roles.errors).toEqual(["roles: must be an object"]);

    const dark = reject({ dark: [] });
    expect(dark.ok).toBe(false);
    if (!dark.ok) expect(dark.errors).toEqual(["dark: must be an object or null"]);
  });

  it("rejects a constructor key at top level and in roles", () => {
    const top = reject({ constructor: {} });
    expect(top.ok).toBe(false);
    if (!top.ok) expect(top.errors).toEqual(["constructor: unknown key"]);

    const inRoles = reject({ roles: { constructor: "#ffffff" } });
    expect(inRoles.ok).toBe(false);
    if (!inRoles.ok) expect(inRoles.errors).toEqual(["roles.constructor: unknown key"]);
  });

  it.each([5, ["mytutor"], {}, "constructor", "toString"])(
    "rejects extends %s",
    value => {
      const result = reject({ extends: value });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors).toEqual(["extends: must name a built-in theme"]);
    },
  );

  it.each([
    "#fff;}body{color:red}",
    "@import url(https://x/evil.css)",
    "\\75 rl(https://x/evil)",
    "url(https://x)",
    "expression(alert(1))",
  ])("rejects a CSS-injection string %s", value => {
    const result = reject({ roles: { brand: value } });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        "roles.brand: must be a colour (#rgb, #rrggbb, #rrggbbaa, rgb(), rgba() or oklch())",
      ]);
    }
  });
});

describe("light roles on root themes", () => {
  it("a root theme without roles reports every role, including artScreen and the foreground roles", () => {
    const json = builtinSource("mytutor");
    delete json.roles;
    const result = validateTheme(json, { builtins: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toHaveLength(ROLE_NAMES.length);
      for (const name of ROLE_NAMES) expect(result.errors).toContain(`roles.${name}: missing`);
      expect(result.errors).toEqual(expect.arrayContaining(["roles.artScreen: missing", "roles.successForeground: missing"]));
    }
  });

  it("a root theme that omits artScreen fails, while an extends theme inherits it", () => {
    const root = builtinSource("mytutor");
    delete root.roles.artScreen;
    const rootResult = validateTheme(root, { builtins: {} });
    expect(rootResult.ok).toBe(false);
    if (!rootResult.ok) expect(rootResult.errors).toEqual(["roles.artScreen: missing"]);

    const inherited = { schemaVersion: 1, id: "probe-inherit", label: "Probe", description: "", extends: "mytutor" };
    const result = validateTheme(inherited, { builtins: builtins() });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.theme.roles.artScreen).toBe(mytutorBuiltin().roles.artScreen);
  });
});

describe("dark sets on root themes", () => {
  it("a root theme must spell out every dark role, not borrow the light value", () => {
    const json = builtinSource("mytutor");
    delete json.dark.roles.brand;
    const result = validateTheme(json, { builtins: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toEqual(["dark.roles.brand: missing"]);
  });

  it("a root dark set with no roles reports every dark role", () => {
    const json = builtinSource("mytutor");
    delete json.dark.roles;
    const result = validateTheme(json, { builtins: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toHaveLength(ROLE_NAMES.length);
      for (const name of ROLE_NAMES) expect(result.errors).toContain(`dark.roles.${name}: missing`);
    }
  });

  it("a root theme must spell out every dark gradient", () => {
    const json = builtinSource("mytutor");
    delete json.dark.gradients.hero;
    const result = validateTheme(json, { builtins: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toEqual(["dark.gradients.hero: missing"]);
  });

  it("a root dark gradient must give its angle and stops", () => {
    const json = builtinSource("mytutor");
    delete json.dark.gradients.brand.stops;
    const result = validateTheme(json, { builtins: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toEqual(["dark.gradients.brand.stops: missing"]);
  });

  it("a theme that extends a built-in still inherits the dark roles it leaves out", () => {
    const base = themes.find((theme: { id: string }) => theme.id === "mytutor");
    if (!base?.dark) throw new Error("the mytutor built-in must ship a dark set");
    const result = validateTheme(
      { schemaVersion: 1, id: "test-theme", label: "T", description: "d", extends: "mytutor", dark: { roles: { canvas: "#000000" } } },
      { builtins: { mytutor: base } },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.theme.dark?.roles.canvas).toBe("#000000");
      expect(result.theme.dark?.roles.text).toBe(base.dark.roles.text);
    }
  });
});

describe("the field shadow", () => {
  const resolvedPop = () => {
    const result = validateTheme(builtinSource("pop"), { builtins: {} });
    if (!result.ok) throw new Error(`pop must validate: ${result.errors.join("; ")}`);
    return result.theme;
  };

  it("a root theme that names none draws fields with its own control shadow", () => {
    const result = validateTheme(builtinSource("friendly"), { builtins: {} });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.theme.shape.shadow.control.length).toBeGreaterThan(0);
    expect(result.theme.shape.shadow.field).toEqual(result.theme.shape.shadow.control);
  });

  it("a root theme can name a flat field shadow under a lifted control shadow", () => {
    const pop = resolvedPop();
    expect(pop.shape.shadow.control.length).toBeGreaterThan(0);
    expect(pop.shape.shadow.field).toEqual([]);
  });

  it("a theme that extends Pop inherits the flat field shadow and may override it", () => {
    const inherited = validateTheme(minimal({ extends: "pop" }), { builtins: { pop: resolvedPop() } });
    expect(inherited.ok).toBe(true);
    if (inherited.ok) expect(inherited.theme.shape.shadow.field).toEqual([]);

    const layer = { x: 0, y: 1, blur: 2, spread: 0, color: "#000000" };
    const overridden = validateTheme(
      minimal({ extends: "pop", shape: { shadow: { field: [layer] } } }),
      { builtins: { pop: resolvedPop() } },
    );
    expect(overridden.ok).toBe(true);
    if (overridden.ok) expect(overridden.theme.shape.shadow.field).toEqual([layer]);
  });

  it("rejects a malformed field shadow with its path", () => {
    expectRejected(
      minimal({ shape: { shadow: { field: [{ x: 0, y: 1, blur: 2, role: "text", color: "#000000" }] } } }),
      "shape.shadow.field",
    );
  });
});