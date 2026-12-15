import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { ANTD_THEMES } from "@/shared/design/generated/antd-themes";
import {
  DEFAULT_THEME_ID,
  FONT_VARS,
  THEMES,
} from "@/shared/design/generated/tokens";
import { BUILTIN_THEME_SOURCES } from "@/shared/design/generated/theme-sources";
import {
  BUILTIN_THEME_ERRORS,
  loadBuiltinThemes,
  themes,
} from "@/shared/design/source/themes.mjs";
import {
  BORDER_ROLES,
  FONT_FAMILIES,
  OPTIONAL_RADIUS_ROLES,
  OPTIONAL_SHADOW_ROLES,
  PATTERN_KINDS,
  RADIUS_ROLES,
  ROLE_NAMES,
  SEMANTIC_ROLES,
  SHADOW_ROLES,
} from "@/shared/design/source/theme-format.mjs";
import { contrastRatio, validateTheme } from "@/shared/design/source/theme-validate.mjs";

// Run from the web root (vitest and the node lane both do); CommonJS-safe, so no import.meta.
const webRoot = process.cwd();
const read = (relative: string) => fs.readFileSync(path.join(webRoot, relative), "utf8");

// Picker order. Every built-in id is checked for JSON validity, dark sets and antd contrast.
const BUILT_IN_IDS = ["pop", "mytutor", "friendly", "mytutor-contrast"];
// Only MyTutorOS and High contrast have a captured pre-change baseline to compare against.
const BASELINE_IDS = ["mytutor", "mytutor-contrast"];
// A generated colour (hex, rgb(a) or oklch) or a gradient image.
const COLOUR_OR_GRADIENT = /^(#[0-9a-f]{3,8}|rgba?\(|oklch\(|linear-gradient\()/i;
const BEFORE_CSS = read("tests/fixtures/design-before/tokens.css");
const GENERATED_CSS = read("shared/design/generated/tokens.css");

type Schema = Record<string, any>;

const schema = JSON.parse(read("shared/design/schema/theme.schema.json")) as Schema;

function errorsOf(result: ReturnType<typeof validateTheme>): string[] {
  return result.ok ? [] : result.errors;
}

/** Tiny JSON Schema walker: the subset theme.schema.json uses (no new dependency). */
function resolveRef(root: Schema, ref: string): Schema {
  const target = root.$defs?.[ref.replace(/^#\/\$defs\//, "")];
  if (!target) throw new Error(`unknown $ref ${ref}`);
  return target;
}

function typeMatches(type: string, value: unknown): boolean {
  switch (type) {
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      throw new Error(`unsupported schema type ${type}`);
  }
}

function schemaErrors(node: Schema, value: unknown, at: string, root: Schema): string[] {
  if (node.$ref) return schemaErrors(resolveRef(root, node.$ref), value, at, root);
  const errors: string[] = [];
  if (
    node.anyOf &&
    !node.anyOf.some((branch: Schema) => schemaErrors(branch, value, at, root).length === 0)
  ) {
    errors.push(`${at}: matches none of the allowed forms`);
  }
  if (
    node.oneOf &&
    node.oneOf.filter((branch: Schema) => schemaErrors(branch, value, at, root).length === 0).length !== 1
  ) {
    errors.push(`${at}: must match exactly one of the allowed forms`);
  }
  if ("const" in node && value !== node.const) errors.push(`${at}: must be ${JSON.stringify(node.const)}`);
  if (node.enum && !node.enum.includes(value)) errors.push(`${at}: must be one of ${node.enum.join(", ")}`);
  if (node.type) {
    const types: string[] = Array.isArray(node.type) ? node.type : [node.type];
    if (!types.some(type => typeMatches(type, value))) {
      return [...errors, `${at}: must be ${types.join(" or ")}`];
    }
  }
  if (typeof value === "string") {
    if (node.minLength !== undefined && value.length < node.minLength) errors.push(`${at}: too short`);
    if (node.maxLength !== undefined && value.length > node.maxLength) errors.push(`${at}: too long`);
    if (node.pattern !== undefined && !new RegExp(node.pattern).test(value)) {
      errors.push(`${at}: does not match ${node.pattern}`);
    }
  }
  if (typeof value === "number") {
    if (node.minimum !== undefined && value < node.minimum) errors.push(`${at}: below ${node.minimum}`);
    if (node.maximum !== undefined && value > node.maximum) errors.push(`${at}: above ${node.maximum}`);
  }
  if (Array.isArray(value)) {
    if (node.maxItems !== undefined && value.length > node.maxItems) errors.push(`${at}: too many items`);
    if (node.items) {
      value.forEach((item, index) => errors.push(...schemaErrors(node.items, item, `${at}[${index}]`, root)));
    }
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of node.required ?? []) {
      if (!(key in record)) errors.push(`${at}.${key}: required`);
    }
    if (node.propertyNames) {
      for (const key of Object.keys(record)) {
        errors.push(...schemaErrors(node.propertyNames, key, `${at} key "${key}"`, root));
      }
    }
    for (const [key, child] of Object.entries(record)) {
      const childSchema = node.properties?.[key];
      if (childSchema) {
        errors.push(...schemaErrors(childSchema, child, `${at}.${key}`, root));
      } else if (node.additionalProperties === false) {
        errors.push(`${at}.${key}: unknown key`);
      } else if (node.additionalProperties && typeof node.additionalProperties === "object") {
        errors.push(...schemaErrors(node.additionalProperties, child, `${at}.${key}`, root));
      }
    }
  }
  return errors;
}

function declarationsOf(body: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) map.set(match[1], match[2].trim());
  return map;
}

/** Declarations of one theme rule: the light rule (no data-mode) or the dark rule (data-mode="dark"). */
function themeBlock(css: string, id: string, mode: "light" | "dark"): Map<string, string> {
  // Comments can name data-mode; strip them so they cannot leak into a selector.
  const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of code.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1];
    if (!selector.includes(`[data-theme="${id}"]`)) continue;
    if (selector.includes('data-mode="dark"') === (mode === "dark")) return declarationsOf(match[2]);
  }
  throw new Error(`no ${mode} block for ${id}`);
}

/** Declarations of the light rule for a theme (the rule whose selector names it, without a mode). */
function lightBlock(css: string, id: string): Map<string, string> {
  return themeBlock(css, id, "light");
}

type BuiltRecord = {
  roles: Record<string, string>;
  hasDark: boolean;
  dark: { roles: Record<string, string>; cssVars: Record<string, string> } | null;
};

/** The generated typed record for a built-in id. */
function built(id: string): BuiltRecord {
  return THEMES[id as keyof typeof THEMES] as unknown as BuiltRecord;
}

/** Parses the captured antd fixture: `export const ANTD_THEMES: ... = <json>;`. */
function antdFixture(text: string): Record<string, { token: Record<string, unknown> }> {
  const start = text.indexOf("export const ANTD_THEMES");
  return JSON.parse(text.slice(text.indexOf("=", start) + 1, text.lastIndexOf(";")));
}

describe("built-in theme JSON", () => {
  it("every built-in file passes validateTheme and the JSON Schema", () => {
    expect(fs.readdirSync(path.join(webRoot, "shared", "design", "themes")).sort()).toEqual(
      BUILT_IN_IDS.map(id => `${id}.theme.json`).sort(),
    );
    for (const id of BUILT_IN_IDS) {
      const json = JSON.parse(read(`shared/design/themes/${id}.theme.json`));
      expect(errorsOf(validateTheme(json, { builtins: {} })), `${id} validateTheme`).toEqual([]);
      expect(schemaErrors(schema, json, "theme", schema), `${id} schema`).toEqual([]);
    }
  });

  it("the schema and the validator agree that only the control border takes a filledRole", () => {
    const pop = JSON.parse(read("shared/design/themes/pop.theme.json"));
    expect(pop.shape.border.control.filledRole).toBe("ink");

    const panel = structuredClone(pop);
    panel.shape.border.panel = { ...panel.shape.border.panel, filledRole: "ink" };
    expect(errorsOf(validateTheme(panel, { builtins: {} })).join("\n"), "validator").toMatch(/filledRole/);
    expect(schemaErrors(schema, panel, "theme", schema).join("\n"), "schema").toMatch(/filledRole/);

    expect(errorsOf(validateTheme(pop, { builtins: {} })), "validator control").toEqual([]);
    expect(schemaErrors(schema, pop, "theme", schema), "schema control").toEqual([]);
  });

  it("the schema and the validator agree that a shadow layer takes exactly one of role or color, and a label needs a visible character", () => {
    const pop = JSON.parse(read("shared/design/themes/pop.theme.json"));
    const both = structuredClone(pop);
    both.shape.shadow.card = [{ x: 0, y: 1, blur: 2, spread: 0, role: "ink", color: "#000000" }];
    const neither = structuredClone(pop);
    neither.shape.shadow.card = [{ x: 0, y: 1, blur: 2, spread: 0 }];
    const blankLabel = structuredClone(pop);
    blankLabel.label = "   ";
    for (const [name, input] of [["role and color", both], ["neither", neither], ["blank label", blankLabel]] as const) {
      expect(errorsOf(validateTheme(input, { builtins: {} })), `validator ${name}`).not.toEqual([]);
      expect(schemaErrors(schema, input, "theme", schema), `schema ${name}`).not.toEqual([]);
    }
  });

  it("the schema enums match the theme format", () => {
    expect(schema.$defs.roleName.enum).toEqual(ROLE_NAMES);
    expect(schema.$defs.fontFamily.enum).toEqual(Object.keys(FONT_FAMILIES));
    expect(schema.$defs.radiusRole.enum).toEqual([...RADIUS_ROLES, ...OPTIONAL_RADIUS_ROLES]);
    expect(schema.$defs.borderRole.enum).toEqual(BORDER_ROLES);
    expect(schema.$defs.shadowRole.enum).toEqual([...SHADOW_ROLES, ...OPTIONAL_SHADOW_ROLES]);
    expect(schema.$defs.patternKind.enum).toEqual(PATTERN_KINDS);
  });

  it("the loader resolves the picker order with no errors", () => {
    expect(BUILTIN_THEME_ERRORS).toEqual([]);
    expect(themes.map(theme => theme.id)).toEqual(BUILT_IN_IDS);
    expect(DEFAULT_THEME_ID).toBe("pop");
  });

  it("reports a broken built-in by id and keeps the valid ones", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mytutor-themes-"));
    try {
      const broken = JSON.parse(read("shared/design/themes/mytutor.theme.json"));
      broken.roles.brand = "url(https://example.com/x.png)";
      fs.writeFileSync(path.join(dir, "mytutor.theme.json"), JSON.stringify(broken));
      for (const id of ["pop", "friendly", "mytutor-contrast"]) {
        fs.writeFileSync(path.join(dir, `${id}.theme.json`), read(`shared/design/themes/${id}.theme.json`));
      }
      const loaded = loadBuiltinThemes({ dir });
      expect(loaded.errors).toEqual([
        "mytutor: roles.brand: must be a colour (#rgb, #rrggbb, #rrggbbaa, rgb(), rgba() or oklch())",
      ]);
      expect(loaded.themes.map(theme => theme.id)).toEqual(["pop", "friendly", "mytutor-contrast"]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a theme without extends must spell out its fonts, shape and gradients", () => {
    const json = JSON.parse(read("shared/design/themes/mytutor.theme.json"));
    delete json.shape;
    delete json.fonts;
    const errors = errorsOf(validateTheme(json, { builtins: {} }));
    expect(errors).toEqual(
      expect.arrayContaining([
        "fonts.body: missing",
        "shape.radius.chip: missing",
        "shape.border.panel: missing",
        "shape.shadow.card: missing",
        "shape.controlLift: missing",
        "shape.pagePattern: missing",
      ]),
    );
  });
});

describe("generated tokens.css keeps the built-in values", () => {
  for (const id of BASELINE_IDS) {
    it(`${id}: every role and gradient variable matches the captured baseline`, () => {
      const before = lightBlock(BEFORE_CSS, id);
      const after = lightBlock(GENERATED_CSS, id);
      const names = [...before.keys()].filter(
        name => name.startsWith("--color-") || name.startsWith("--gradient-"),
      );
      expect(names).toHaveLength(48);
      for (const name of names) expect(after.get(name), `${id} ${name}`).toBe(before.get(name));
    });
  }

  it("radius and the card/raised shadows are theme variables with today's values", () => {
    const CARD_SHADOW = "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)";
    const RAISED_SHADOW = "0 4px 6px -2px rgba(15, 23, 42, 0.05), 0 12px 24px -6px rgba(15, 23, 42, 0.10)";
    expect(BEFORE_CSS).toContain(`--shadow-card: ${CARD_SHADOW};`);
    expect(BEFORE_CSS).toContain(`--shadow-raised: ${RAISED_SHADOW};`);
    for (const id of BASELINE_IDS) {
      const block = lightBlock(GENERATED_CSS, id);
      expect(block.get("--radius-card")).toBe("16px");
      expect(block.get("--radius-control")).toBe("10px");
      expect(block.get("--shadow-card"), `${id} card shadow`).toBe(CARD_SHADOW);
      expect(block.get("--shadow-raised"), `${id} raised shadow`).toBe(RAISED_SHADOW);
    }
  });

  it("the control lift keeps the base unit: unitless 0 for MyTutorOS and High contrast", () => {
    // Captured from the base commit 765c9ce (generated tokens.css): `--control-lift: 0;`.
    // The fixture file above does not carry this variable, so the literal is pinned here.
    const BASE_CONTROL_LIFT: Record<string, string> = { mytutor: "0", "mytutor-contrast": "0" };
    for (const id of BASELINE_IDS) {
      expect(lightBlock(GENERATED_CSS, id).get("--control-lift"), id).toBe(BASE_CONTROL_LIFT[id]);
    }
  });

  it("popover shadow, chip and panel radii keep today's values", () => {
    const POPOVER_SHADOW = "0 8px 16px -8px rgba(15, 23, 42, 0.12), 0 24px 48px -12px rgba(15, 23, 42, 0.18)";
    expect(BEFORE_CSS).toContain(`--shadow-popover: ${POPOVER_SHADOW};`);
    expect(BEFORE_CSS).toContain("--radius-sm: 8px;");
    expect(BEFORE_CSS).toContain("--radius-2xl: 20px;");
    for (const id of BASELINE_IDS) {
      const block = lightBlock(GENERATED_CSS, id);
      expect(block.get("--shadow-popover"), `${id} popover`).toBe(POPOVER_SHADOW);
      expect(block.get("--radius-chip"), `${id} chip = 8px`).toBe("8px");
      expect(block.get("--radius-panel"), `${id} panel = 20px`).toBe("20px");
    }
  });
});

describe("generated antd and typed records", () => {
  const beforeAntd = antdFixture(read("tests/fixtures/design-before/antd-themes.ts.txt"));

  for (const id of BASELINE_IDS) {
    it(`ANTD_THEMES.${id}.light equals the baseline except token.fontFamily`, () => {
      const before = structuredClone(beforeAntd[id]);
      const after = structuredClone(ANTD_THEMES[id as keyof typeof ANTD_THEMES].light) as {
        token: Record<string, unknown>;
      };
      expect(after.token.fontFamily).toBe("var(--font-body), system-ui, sans-serif");
      delete before.token.fontFamily;
      delete after.token.fontFamily;
      expect(after).toStrictEqual(before);
    });
  }

  it("theme records carry shape, fonts and the raw sources", () => {
    expect(THEMES.mytutor.shape.radius).toEqual({ chip: 8, control: 10, card: 16, panel: 20, nav: 10 });
    expect(THEMES.mytutor.fonts).toEqual({ display: "Inter", body: "Inter", reading: "Lora" });
    for (const id of BUILT_IN_IDS) {
      expect(BUILTIN_THEME_SOURCES[id as keyof typeof BUILTIN_THEME_SOURCES]).toEqual(
        JSON.parse(read(`shared/design/themes/${id}.theme.json`)),
      );
    }
    expect(FONT_VARS).toEqual(FONT_FAMILIES);
  });
});

describe("dark sets", () => {
  // Light values that a dark set must not reuse: surfaces, status tints, focus, scrim, gradients.
  const MUST_DIFFER = [
    "--color-canvas",
    "--color-surface",
    "--color-text",
    "--color-brand-soft",
    "--color-success-soft",
    "--color-warning-soft",
    "--color-danger-soft",
    "--color-info-soft",
    "--color-focus-ring",
    "--color-overlay",
    "--gradient-hero",
    "--gradient-brand",
  ];

  for (const id of BUILT_IN_IDS) {
    it(`${id}: ships a dark set with every role, gradient and antd config`, () => {
      const theme = built(id);
      expect(theme.hasDark, `${id} hasDark`).toBe(true);
      expect(theme.dark, `${id} dark`).not.toBeNull();
      expect(Object.keys(theme.dark?.roles ?? {}).sort(), `${id} dark roles`).toEqual(
        [...ROLE_NAMES].sort(),
      );
      expect(ANTD_THEMES[id as keyof typeof ANTD_THEMES].dark, `${id} antd dark`).not.toBeNull();
    });

    it(`${id}: the dark block defines every role and gradient variable`, () => {
      const dark = themeBlock(GENERATED_CSS, id, "dark");
      for (const variable of [...Object.values(SEMANTIC_ROLES), "--gradient-hero", "--gradient-brand"]) {
        expect(dark.get(variable), `${id} dark ${variable}`).toMatch(COLOUR_OR_GRADIENT);
      }
    });

    it(`${id}: the dark block never reuses a light surface, tint, focus, scrim or gradient`, () => {
      const light = themeBlock(GENERATED_CSS, id, "light");
      const dark = themeBlock(GENERATED_CSS, id, "dark");
      for (const name of MUST_DIFFER) {
        expect(dark.get(name), `${id} ${name} differs from light`).not.toBe(light.get(name));
      }
    });

    it(`${id}: brand text in the light and the dark block is that theme's brandText role`, () => {
      expect(themeBlock(GENERATED_CSS, id, "light").get("--color-brand-text"), `${id} light`).toBe(
        built(id).roles.brandText,
      );
      expect(themeBlock(GENERATED_CSS, id, "dark").get("--color-brand-text"), `${id} dark`).toBe(
        built(id).dark?.roles.brandText,
      );
    });

    it(`${id}: the focus ring is visible on canvas and card in both modes`, () => {
      const modes = { light: built(id).roles, dark: built(id).dark?.roles ?? {} };
      for (const [mode, roles] of Object.entries(modes)) {
        for (const background of ["canvas", "surface"]) {
          const ratio = contrastRatio(roles.focusRing, roles[background]);
          expect(ratio, `${id} ${mode} focus ring on ${background}`).toBeGreaterThanOrEqual(3);
        }
      }
    });

    it(`${id}: the antd dark config follows the dark roles`, () => {
      const antd = ANTD_THEMES[id as keyof typeof ANTD_THEMES].dark;
      const roles = built(id).dark?.roles ?? {};
      expect(antd, `${id} antd dark`).not.toBeNull();
      expect(antd?.token?.colorBgLayout).toBe(roles.canvas);
      expect(antd?.token?.colorBgContainer).toBe(roles.surface);
      expect(antd?.token?.colorText).toBe(roles.text);
    });

    it(`${id}: antd dark brand text tokens reach 4.5:1 on dark canvas and surface`, () => {
      const antd = ANTD_THEMES[id as keyof typeof ANTD_THEMES].dark as unknown as {
        token: Record<string, string | undefined>;
        components: Record<string, Record<string, string | undefined>>;
      };
      const roles = built(id).dark?.roles ?? {};
      const textTokens: Array<[string, string | undefined]> = [
        ["token.colorLink", antd.token.colorLink],
        ["token.colorLinkHover", antd.token.colorLinkHover],
        ["token.colorLinkActive", antd.token.colorLinkActive],
        ["token.colorPrimaryText", antd.token.colorPrimaryText],
        ["token.colorPrimaryTextHover", antd.token.colorPrimaryTextHover],
        ["token.colorPrimaryTextActive", antd.token.colorPrimaryTextActive],
        ["Tabs.itemSelectedColor", antd.components.Tabs?.itemSelectedColor],
        ["Tabs.itemHoverColor", antd.components.Tabs?.itemHoverColor],
        ["Tabs.itemActiveColor", antd.components.Tabs?.itemActiveColor],
        ["Menu.horizontalItemSelectedColor", antd.components.Menu?.horizontalItemSelectedColor],
        ["Menu.horizontalItemHoverColor", antd.components.Menu?.horizontalItemHoverColor],
        ["Pagination.itemActiveColor", antd.components.Pagination?.itemActiveColor],
        ["Pagination.itemActiveColorHover", antd.components.Pagination?.itemActiveColorHover],
      ];
      for (const [name, colour] of textTokens) {
        expect(colour, `${id} ${name} is set in dark`).toMatch(/^#[0-9a-f]{6}$/i);
        for (const background of ["canvas", "surface"]) {
          const ratio = contrastRatio(colour as string, roles[background]);
          expect(ratio, `${id} ${name} on dark ${background}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      // Pagination's active item text sits on the brandSoft fill, not on canvas or surface.
      const activePage = antd.components.Pagination?.itemActiveColor as string;
      expect(contrastRatio(activePage, roles.brandSoft), `${id} Pagination.itemActiveColor on brandSoft`).toBeGreaterThanOrEqual(4.5);
    });

    it(`${id}: antd light links, tabs and pagination text stay readable`, () => {
      // Light antd reads `brand` as text for links and tab state. Where brand fails 4.5:1
      // on the surfaces (Pop) the readable role is used; pagination text sits on brandSoft.
      const antd = ANTD_THEMES[id as keyof typeof ANTD_THEMES].light as unknown as {
        token: Record<string, string>;
        components: Record<string, Record<string, string | undefined>>;
      };
      const roles = built(id).roles;
      const textTokens: Array<[string, string | undefined]> = [
        ["token.colorLink", antd.token.colorLink],
        ["token.colorLinkHover", antd.token.colorLinkHover],
        ["Tabs.itemSelectedColor", antd.components.Tabs?.itemSelectedColor],
        ["Tabs.itemHoverColor", antd.components.Tabs?.itemHoverColor],
      ];
      for (const [name, colour] of textTokens) {
        expect(colour, `${id} light ${name} is set`).toMatch(/^#[0-9a-f]{6}$/i);
        for (const background of ["canvas", "surface"]) {
          const ratio = contrastRatio(colour as string, roles[background]);
          expect(ratio, `${id} light ${name} on ${background}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      const activePage = antd.components.Pagination?.itemActiveColor ?? antd.token.colorPrimary;
      expect(contrastRatio(activePage, roles.brandSoft), `${id} light Pagination on brandSoft`).toBeGreaterThanOrEqual(4.5);
    });

    it(`${id}: tooltip, popover and primary button labels reach 4.5:1 in both modes`, () => {
      // antd's label colour is white (colorTextLightSolid) unless a component overrides it.
      // Tooltip text is that white on the Tooltip fill; popover text is colorText on the
      // elevated surface; primary button text is Button.primaryColor on colorPrimary.
      for (const mode of ["light", "dark"] as const) {
        const antd = ANTD_THEMES[id as keyof typeof ANTD_THEMES][mode] as unknown as {
          token: Record<string, string>;
          components: Record<string, Record<string, string | undefined>>;
        };
        const tooltipFill = antd.components.Tooltip?.colorBgSpotlight as string;
        expect(contrastRatio("#ffffff", tooltipFill), `${id} ${mode} tooltip`).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(antd.token.colorText, antd.token.colorBgElevated),
          `${id} ${mode} popover`,
        ).toBeGreaterThanOrEqual(4.5);
        const label = antd.components.Button?.primaryColor ?? "#ffffff";
        expect(
          contrastRatio(label, antd.token.colorPrimary),
          `${id} ${mode} primary button`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

describe("Pop and Friendly", () => {
  const source = (id: string) => JSON.parse(read(`shared/design/themes/${id}.theme.json`));

  it("Pop keeps its brand label and brand text readable in both modes", () => {
    const pop = built("pop");
    for (const roles of [pop.roles, pop.dark?.roles ?? {}]) {
      expect(contrastRatio(roles.brandForeground, roles.brand)).toBeGreaterThanOrEqual(4.5);
      for (const background of ["canvas", "surface"]) {
        expect(contrastRatio(roles.brandText, roles[background])).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("Pop is hard-edged: 2px ink control borders, offset shadows, grid pattern, lift 1", () => {
    const shape = source("pop").shape;
    expect(shape.radius).toEqual({ chip: 4, control: 8, card: 12, panel: 12, nav: 32 });
    expect(shape.border.control).toEqual({ width: 2, role: "ink", filledRole: "ink" });
    expect(shape.border.panel).toEqual({ width: 1, role: "borderSubtle" });
    expect(shape.shadow.control).toEqual([{ x: 3, y: 3, blur: 0, spread: 0, role: "ink" }]);
    // Fields rest flat and only lift on hover and focus; buttons keep the signature shadow.
    expect(shape.shadow.field).toEqual([]);
    expect(shape.shadow.card).toEqual([]);
    expect(shape.controlLift).toBe(1);
    // Opacity 0.21: the delta E (CIE76) of the line to the page canvas closest to the mockup's 8.05
    // (0.4 gave 15.1, about twice as visible). See task 12e, S-1.
    expect(shape.pagePattern).toEqual({ kind: "grid", role: "tealSoft", opacity: 0.21, size: 100 });
  });

  it("Friendly is soft: 1px borders, blurred shadows, no lift and no pattern", () => {
    const shape = source("friendly").shape;
    expect(shape.radius).toEqual({ chip: 8, control: 16, card: 20, panel: 20, nav: 32 });
    expect(shape.border.control).toEqual({ width: 1, role: "border" });
    expect(shape.shadow.card).toEqual([]);
    expect(shape.shadow.control[0]).toMatchObject({ role: "ink", opacity: 0.1 });
    expect(shape.controlLift).toBe(0);
    expect(shape.pagePattern).toEqual({ kind: "none" });
  });

  it("MyTutorOS and High contrast keep antd's default control edge (the border role), as in the base app", () => {
    // Plain antd buttons, inputs and selects take shape.border.control. Base drew them with antd's
    // default colorBorder (the border role). borderStrong made them darker and was not disclosed.
    for (const id of ["mytutor", "mytutor-contrast"]) {
      expect(source(id).shape.border.control, id).toEqual({ width: 1, role: "border" });
    }
  });

  it("Pop and Friendly use their mockup font families", () => {
    expect(THEMES.pop.fonts).toEqual({ display: "Lexend", body: "Nunito", reading: "Nunito" });
    expect(THEMES.friendly.fonts).toEqual({
      display: "Bricolage Grotesque",
      body: "Nunito Sans",
      reading: "Nunito Sans",
    });
  });
});

describe("font and border wiring", () => {
  it("next/font loads the six theme families as variables, preloading only Lexend and Nunito", () => {
    const layout = read("app/layout.tsx");
    for (const variable of [
      "--font-inter",
      "--font-lora",
      "--font-bricolage",
      "--font-nunito-sans",
      "--font-lexend",
      "--font-nunito",
    ]) {
      expect(layout).toContain(`variable: "${variable}"`);
    }
    expect(layout).not.toContain('variable: "--font-sans"');
    expect(layout).not.toContain('variable: "--font-serif"');
    const preloaded = [...layout.matchAll(/(\w+)\(\{([^}]*)\}\)/g)]
      .filter(match => /preload:\s*true/.test(match[2]))
      .map(match => match[1])
      .sort();
    expect(preloaded).toEqual(["Lexend", "Nunito"]);
  });

  it("border-control and border-panel are utilities in globals.css", () => {
    const css = read("app/globals.css");
    const utilities = css.slice(css.indexOf("@layer utilities"));
    // Formatting-independent: the rule body must be exactly these declarations.
    const rule = (name: string) =>
      new RegExp(`\\.${name}\\s*\\{\\s*([^}]*?)\\s*\\}`).exec(utilities)?.[1]?.replace(/\s+/g, " ");
    expect(rule("border-control")).toBe(
      "border: var(--border-width-control) solid var(--color-border-control);",
    );
    expect(rule("border-panel")).toBe(
      "border: var(--border-width-panel) solid var(--color-border-panel);",
    );
  });

  it("headings use the display font and prose uses the reading and display slots", () => {
    const css = read("app/globals.css");
    expect(css).toMatch(/\n\s*h1,\s*h2,\s*h3\s*\{\s*font-family:\s*var\(--font-display\);\s*\}/);
    expect(css).toMatch(/\.prose\s*\{\s*@apply font-reading text-size-base;\s*\}/);
    expect(css).toMatch(/\.prose h1,\s*\.prose h2,\s*\.prose h3,\s*\.prose h4,\s*\.prose h5,\s*\.prose h6\s*\{\s*@apply font-display;\s*\}/);
    expect(css).toMatch(/\.prose a\s*\{[^}]*color:\s*var\(--color-brand-text\);/);
    expect(css).not.toContain(".dark .prose mark");
    expect(css).toMatch(/\.prose mark\s*\{[^}]*var\(--color-warning-soft\)/);
  });

  it("reduced motion zeroes the control lift at the theme blocks' specificity", () => {
    const css = read("app/globals.css");
    // Theme blocks set --control-lift on :root[data-theme] (0,2,0); a bare :root would lose.
    expect(css).toMatch(
      /prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?:root,\s*:root\[data-theme\]\s*\{\s*--control-lift:\s*0px;\s*\}/,
    );
  });
});
