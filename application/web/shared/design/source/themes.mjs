/**
 * Built-in themes. Each built-in is a JSON document in shared/design/themes/
 * (`<id>.theme.json`). This module loads and validates them with
 * theme-validate.mjs; generate.mjs compiles the result (theme-compile.mjs) into
 * the generated artifacts.
 *
 * Adding a built-in = add its JSON file, list its id in THEME_PICKER_ORDER, then
 * run `npm run tokens:build`. Nothing in feature code changes.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { SEMANTIC_ROLES } from "./theme-format.mjs";
import { CONTRAST_PAIRS, validateTheme } from "./theme-validate.mjs";

export { CONTRAST_PAIRS, SEMANTIC_ROLES };

/** Built-in ids in picker order. Each needs a file in shared/design/themes. */
export const THEME_PICKER_ORDER = ["pop", "mytutor", "friendly", "mytutor-contrast"];

/** Fresh visitors, and stored values that are unknown or legacy, resolve to this. */
export const DEFAULT_THEME_ID = "pop";

// Not `new URL(relative, import.meta.url)`: under vitest's jsdom environment the
// global URL constructor is jsdom's and resolves that to an http:// URL.
const THEMES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "themes");
const FILE_SUFFIX = ".theme.json";

/**
 * Legacy product variables. They keep ~1,000 existing `var(--…)` references
 * working while feature code migrates to the role utilities. Delete this map
 * (and the emitted aliases) in the final cleanup sweep.
 */
export const LEGACY_ALIASES = {
  "--background": "--color-canvas",
  "--foreground": "--color-text",
  "--card": "--color-surface",
  "--card-foreground": "--color-text",
  "--popover": "--color-surface-raised",
  "--popover-foreground": "--color-text",
  "--primary": "--color-brand",
  "--primary-foreground": "--color-brand-foreground",
  "--ink": "--color-ink",
  "--ink-foreground": "--color-ink-foreground",
  "--secondary": "--color-surface-subtle",
  "--secondary-foreground": "--color-text",
  "--muted": "--color-surface-muted",
  "--muted-foreground": "--color-text-muted",
  "--accent": "--color-brand-soft",
  "--accent-foreground": "--color-brand-soft-foreground",
  "--destructive": "--color-danger",
  "--destructive-foreground": "#ffffff",
  "--border": "--color-border",
  "--input": "--color-border-strong",
  "--ring": "--color-focus-ring",
  "--overlay": "--color-overlay",
  "--violet": "--color-violet",
  "--violet-foreground": "--color-violet-soft-foreground",
  "--violet-surface": "--color-violet-soft",
  "--rose": "--color-rose",
  "--rose-surface": "--color-rose-soft",
  "--teal": "--color-teal",
  "--teal-surface": "--color-teal-soft",
  "--accent-teal": "--color-teal",
  "--accent-navy": "--color-ink",
  "--surface-tint": "--color-surface-subtle",
  "--surface-raised": "--color-surface-raised",
  "--success": "--color-success",
  "--success-foreground": "--color-success-soft-foreground",
  "--success-surface": "--color-success-soft",
  "--warning": "--color-warning",
  "--warning-foreground": "--color-warning-soft-foreground",
  "--warning-surface": "--color-warning-soft",
  "--star": "--color-star",
  "--flashcard": "--color-violet",
  "--info": "--color-info",
  "--info-foreground": "--color-info-soft-foreground",
  "--info-surface": "--color-info-soft",
  "--gradient-hero": "--gradient-hero",
};

/**
 * Loads and validates the built-in theme files. Problems are collected, not
 * thrown, so the build can list every one and exit 1.
 *
 * @param {{ dir?: string }} [options]
 * @returns {{ themes: import("./theme-format.mjs").ResolvedTheme[], sources: Record<string, object>, errors: string[] }}
 *   themes: resolved themes in picker order (a failed built-in is absent);
 *   sources: raw JSON by id; errors: each prefixed with the theme id.
 */
export function loadBuiltinThemes({ dir = THEMES_DIR } = {}) {
  const errors = [];
  const sources = {};
  const themes = [];
  const resolved = {};

  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(FILE_SUFFIX)) continue;
    const id = name.slice(0, -FILE_SUFFIX.length);
    if (!THEME_PICKER_ORDER.includes(id)) errors.push(`${name}: not listed in THEME_PICKER_ORDER`);
  }

  for (const id of THEME_PICKER_ORDER) {
    const file = path.join(dir, `${id}${FILE_SUFFIX}`);
    let json;
    try {
      json = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      const reason = error.code === "ENOENT" ? "file missing" : error.message;
      errors.push(`${id}: cannot load ${path.basename(file)}: ${reason}`);
      continue;
    }
    sources[id] = json;
    const result = validateTheme(json, { builtins: resolved });
    if (!result.ok) {
      for (const message of result.errors) errors.push(`${id}: ${message}`);
      continue;
    }
    if (result.theme.id !== id) {
      errors.push(`${id}: file declares id "${result.theme.id}"`);
      continue;
    }
    resolved[id] = result.theme;
    themes.push(result.theme);
  }

  return { themes, sources, errors };
}

const LOADED = loadBuiltinThemes();

/** Resolved built-in themes in picker order. */
export const themes = LOADED.themes;

/** Raw built-in JSON by id (the runtime reads these). */
export const BUILTIN_THEME_JSON = LOADED.sources;

/** Problems found in the built-in files. Empty when every built-in is valid. */
export const BUILTIN_THEME_ERRORS = LOADED.errors;
