/**
 * Theme runtime: the built-in themes plus themes registered at runtime from
 * JSON. Nothing from outside reaches the DOM or the registry unvalidated:
 * registerTheme runs validateTheme (and a compile check) first. Only one
 * `<style id="mt-runtime-theme">` element exists, filled with `textContent`.
 *
 * Imports only generated tokens and the pure source modules, so shared/design
 * stays free of app state. The DOM is touched only inside functions that run
 * in the browser (guarded by `typeof document`).
 */

import { ANTD_THEMES } from "./generated/antd-themes";
import {
  BUILTIN_THEME_SOURCES,
  THEMES,
  THEME_IDS,
  type ThemeDefinition,
  type ThemeId,
} from "./generated/tokens";
import { compileTheme, themeCss } from "./source/theme-compile.mjs";
import { LEGACY_ALIASES } from "./source/legacy-aliases.mjs";
import { validateTheme } from "./source/theme-validate.mjs";
import type { ResolvedMode, ResolvedTheme } from "./theme-types";

const STYLE_ID = "mt-runtime-theme";

export type RegisterThemeResult =
  | { ok: true; id: string }
  | { ok: false; errors: string[] };

export type ThemeListing = {
  id: string;
  label: string;
  description: string;
  hasDark: boolean;
  builtin: boolean;
};

let builtinCache: Record<string, ResolvedTheme> | null = null;
const runtimeThemes = new Map<string, ResolvedTheme>();
let activeRuntimeId: string | null = null;

function isBuiltinId(id: string): id is ThemeId {
  return (THEME_IDS as readonly string[]).includes(id);
}

/**
 * The built-ins resolved through the validator, in picker order. Generated
 * built-ins were validated at build time; this re-resolves them so runtime
 * themes can `extends` them. Throws only if the generated data is broken.
 */
function builtinThemes(): Record<string, ResolvedTheme> {
  if (builtinCache) return builtinCache;
  const resolved: Record<string, ResolvedTheme> = {};
  for (const id of THEME_IDS) {
    const result = validateTheme(BUILTIN_THEME_SOURCES[id], { builtins: resolved });
    if (!result.ok) {
      throw new Error(`built-in theme "${id}" failed validation: ${result.errors.join("; ")}`);
    }
    resolved[id] = result.theme;
  }
  builtinCache = resolved;
  return resolved;
}

function themeFor(id: string): ResolvedTheme | null {
  if (isBuiltinId(id)) return builtinThemes()[id] ?? null;
  return runtimeThemes.get(id) ?? null;
}

function listingOf(theme: ResolvedTheme, builtin: boolean): ThemeListing {
  return {
    id: theme.id,
    label: theme.label,
    description: theme.description,
    hasDark: theme.dark !== null,
    builtin,
  };
}

/** True for a built-in id or a theme registered with registerTheme. */
export function isKnownThemeId(id: string): boolean {
  return isBuiltinId(id) || runtimeThemes.has(id);
}

/** True when the theme has a dark colour set. Unknown ids have none. */
export function themeHasDark(id: string): boolean {
  return themeFor(id)?.dark != null;
}

/** Built-ins in picker order, then registered runtime themes. */
export function listThemes(): ThemeListing[] {
  const builtins = builtinThemes();
  const listing = THEME_IDS.map((id) => listingOf(builtins[id], true));
  for (const theme of runtimeThemes.values()) listing.push(listingOf(theme, false));
  return listing;
}

/**
 * Validates theme JSON and registers it. A theme that fails validation, or
 * whose compiled output cannot be built, is not registered and nothing changes.
 * Re-registering an id replaces it; if that theme is the one applied, its style
 * is refreshed.
 */
export function registerTheme(json: unknown): RegisterThemeResult {
  const result = validateTheme(json, { builtins: builtinThemes(), reservedIds: [...THEME_IDS] });
  if (!result.ok) return { ok: false, errors: result.errors };
  const theme = result.theme;
  try {
    themeCss(theme, { isDefault: false });
    compileTheme(theme, "light");
    if (theme.dark) compileTheme(theme, "dark");
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : String(error)] };
  }
  runtimeThemes.set(theme.id, theme);
  if (activeRuntimeId === theme.id) applyRuntimeThemeStyles(theme.id);
  return { ok: true, id: theme.id };
}

/**
 * Makes a registered runtime theme's CSS the one installed theme style. For a
 * built-in or unknown id it removes the style by id from the document, whichever
 * module instance installed it, so a stray element (HMR, a second instance)
 * cannot survive a switch to a built-in.
 */
export function applyRuntimeThemeStyles(id: string): void {
  if (typeof document === "undefined") return;
  const theme = runtimeThemes.get(id);
  if (!theme) {
    document.getElementById(STYLE_ID)?.remove();
    activeRuntimeId = null;
    return;
  }
  document.getElementById(STYLE_ID)?.remove();
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = themeCss(theme, { isDefault: false });
  document.head.appendChild(style);
  activeRuntimeId = theme.id;
}

/**
 * antd ThemeConfig tokens for a theme in a mode: built-ins from the generated
 * ANTD_THEMES, runtime themes compiled on demand. A light-only theme returns its
 * light config for dark. Returns null for an unknown id.
 */
export function getAntdTokens(id: string, mode: ResolvedMode): object | null {
  if (isBuiltinId(id)) {
    const entry = ANTD_THEMES[id];
    return mode === "dark" && entry.dark ? entry.dark : entry.light;
  }
  const theme = runtimeThemes.get(id);
  if (!theme) return null;
  const effective: ResolvedMode = mode === "dark" && theme.dark ? "dark" : "light";
  return compileTheme(theme, effective).antdConfig;
}

/**
 * The ThemeDefinition the provider exposes for a theme id. Built-ins come from
 * the generated THEMES; runtime themes are compiled from their validated JSON.
 */
export function getThemeDefinition(id: string): ThemeDefinition | null {
  if (isBuiltinId(id)) return THEMES[id];
  const theme = runtimeThemes.get(id);
  if (!theme) return null;
  return {
    id: theme.id,
    label: theme.label,
    description: theme.description,
    colorScheme: "light",
    roles: theme.roles,
    cssVars: compileTheme(theme, "light").cssVars,
    fonts: theme.fonts,
    scale: theme.scale,
    // The validator guarantees the shape; its pagePattern is the wider JSDoc form.
    shape: theme.shape as ThemeDefinition["shape"],
    hasDark: theme.dark !== null,
    dark: theme.dark
      ? { roles: theme.dark.roles, cssVars: compileTheme(theme, "dark").cssVars }
      : null,
  };
}

/**
 * CSS custom properties for a scoped element that shows `id` in `mode`. The
 * design preview uses these instead of applyRuntimeThemeStyles: that writes
 * `:root[data-theme=…]` rules, which reach only the document root, so a scoped
 * preview frame would never receive them. Legacy aliases are included so kit
 * components that still read `--primary`, `--card` and friends render as well.
 * Returns null for an unknown id.
 */
export function themeFrameVars(id: string, mode: ResolvedMode): Record<string, string> | null {
  const definition = getThemeDefinition(id);
  if (!definition) return null;
  const source = mode === "dark" && definition.dark ? definition.dark.cssVars : definition.cssVars;
  const aliases: Record<string, string> = {};
  for (const [name, target] of Object.entries(LEGACY_ALIASES)) {
    // --gradient-hero is already in cssVars; aliasing it to itself would be cyclic.
    if (name === "--gradient-hero") continue;
    aliases[name] = target.startsWith("--") ? `var(${target})` : target;
  }
  return { ...aliases, ...source };
}
