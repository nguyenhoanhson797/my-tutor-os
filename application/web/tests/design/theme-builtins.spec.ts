import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { ANTD_THEMES } from "@/shared/design/generated/antd-themes";
import {
  BUILTIN_THEME_SOURCES,
  DEFAULT_THEME_ID,
  FONT_VARS,
  THEMES,
} from "@/shared/design/generated/tokens";
import {
  BUILTIN_THEME_ERRORS,
  loadBuiltinThemes,
  themes,
} from "@/shared/design/source/themes.mjs";
import {
  BORDER_ROLES,
  FONT_FAMILIES,
  PATTERN_KINDS,
  RADIUS_ROLES,
  ROLE_NAMES,
  SHADOW_ROLES,
} from "@/shared/design/source/theme-format.mjs";
import { validateTheme } from "@/shared/design/source/theme-validate.mjs";

// Run from the web root (vitest and the node lane both do); CommonJS-safe, so no import.meta.
const webRoot = process.cwd();
const read = (relative: string) => fs.readFileSync(path.join(webRoot, relative), "utf8");

const BUILT_IN_IDS = ["mytutor", "mytutor-contrast"];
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

/** Declarations of the light rule for a theme (the rule whose selector names it, without a mode). */
function lightBlock(css: string, id: string): Map<string, string> {
  // Comments can name data-mode; strip them so they cannot leak into a selector.
  const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of code.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1];
    if (selector.includes(`[data-theme="${id}"]`) && !selector.includes("data-mode")) {
      return declarationsOf(match[2]);
    }
  }
  throw new Error(`no light block for ${id}`);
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

  it("the schema enums match the theme format", () => {
    expect(schema.$defs.roleName.enum).toEqual(ROLE_NAMES);
    expect(schema.$defs.fontFamily.enum).toEqual(Object.keys(FONT_FAMILIES));
    expect(schema.$defs.radiusRole.enum).toEqual(RADIUS_ROLES);
    expect(schema.$defs.borderRole.enum).toEqual(BORDER_ROLES);
    expect(schema.$defs.shadowRole.enum).toEqual(SHADOW_ROLES);
    expect(schema.$defs.patternKind.enum).toEqual(PATTERN_KINDS);
  });

  it("the loader resolves the picker order with no errors", () => {
    expect(BUILTIN_THEME_ERRORS).toEqual([]);
    expect(themes.map(theme => theme.id)).toEqual(BUILT_IN_IDS);
    expect(DEFAULT_THEME_ID).toBe("mytutor");
  });

  it("reports a broken built-in by id and keeps the valid ones", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mytutor-themes-"));
    try {
      const broken = JSON.parse(read("shared/design/themes/mytutor.theme.json"));
      broken.roles.brand = "url(https://example.com/x.png)";
      fs.writeFileSync(path.join(dir, "mytutor.theme.json"), JSON.stringify(broken));
      fs.writeFileSync(
        path.join(dir, "mytutor-contrast.theme.json"),
        read("shared/design/themes/mytutor-contrast.theme.json"),
      );
      const loaded = loadBuiltinThemes({ dir });
      expect(loaded.errors).toEqual([
        "mytutor: roles.brand: must be a colour (#rgb, #rrggbb, #rrggbbaa, rgb(), rgba() or oklch())",
      ]);
      expect(loaded.themes.map(theme => theme.id)).toEqual(["mytutor-contrast"]);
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
  for (const id of BUILT_IN_IDS) {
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
    const cardShadow = BEFORE_CSS.match(/--shadow-card: ([^;]+);/)?.[1];
    const raisedShadow = BEFORE_CSS.match(/--shadow-raised: ([^;]+);/)?.[1];
    expect(cardShadow).toBeDefined();
    expect(raisedShadow).toBeDefined();
    for (const id of BUILT_IN_IDS) {
      const block = lightBlock(GENERATED_CSS, id);
      expect(block.get("--radius-card")).toBe("16px");
      expect(block.get("--radius-control")).toBe("10px");
      expect(block.get("--shadow-card")).toBe(cardShadow);
      expect(block.get("--shadow-raised")).toBe(raisedShadow);
    }
  });
});

describe("generated antd and typed records", () => {
  const beforeAntd = antdFixture(read("tests/fixtures/design-before/antd-themes.ts.txt"));

  for (const id of BUILT_IN_IDS) {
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

  it("theme records carry shape, fonts and the raw sources, with no dark set yet", () => {
    expect(THEMES.mytutor.shape.radius).toEqual({ chip: 8, control: 10, card: 16, panel: 20 });
    expect(THEMES.mytutor.fonts).toEqual({ display: "Inter", body: "Inter", reading: "Lora" });
    for (const id of BUILT_IN_IDS) {
      const theme = THEMES[id as keyof typeof THEMES];
      expect(theme.hasDark).toBe(false);
      expect(theme.dark).toBeNull();
      expect(BUILTIN_THEME_SOURCES[id as keyof typeof BUILTIN_THEME_SOURCES]).toEqual(
        JSON.parse(read(`shared/design/themes/${id}.theme.json`)),
      );
    }
    expect(FONT_VARS).toEqual(FONT_FAMILIES);
  });
});

describe("font and border wiring", () => {
  it("next/font variables are --font-inter and --font-lora", () => {
    const layout = read("app/layout.tsx");
    expect(layout).toContain('variable: "--font-inter"');
    expect(layout).toContain('variable: "--font-lora"');
    expect(layout).not.toContain('variable: "--font-sans"');
    expect(layout).not.toContain('variable: "--font-serif"');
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
});
