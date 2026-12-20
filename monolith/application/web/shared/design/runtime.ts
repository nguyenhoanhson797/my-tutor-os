/**
 * Full theme runtime: the built-in themes plus themes registered at runtime
 * from JSON. Nothing from outside reaches the DOM or the registry unvalidated:
 * registerTheme runs validateTheme (and a compile check) first. Only one
 * `<style id="mt-runtime-theme">` element exists, filled with `textContent`.
 *
 * The shell hot path imports `runtime-core.ts` instead of this module, so the
 * validator, compiler, generated antd themes and the raw built-in theme sources
 * stay out of the shared shell chunk. This module adds the heavy registration
 * and preview helpers and registers compiled entries into `runtime-core`, then
 * re-exports the core surface so existing callers of `runtime` keep working.
 */

import { ANTD_THEMES } from "./generated/antd-themes";
import { BUILTIN_THEME_SOURCES } from "./generated/theme-sources";
import { THEME_IDS, type ThemeDefinition, type ThemeId } from "./generated/tokens";
import { compileTheme, themeCss } from "./source/theme-compile.mjs";
import { LEGACY_ALIASES } from "./source/legacy-aliases.mjs";
import { validateTheme } from "./source/theme-validate.mjs";
import type { ResolvedMode, ResolvedTheme } from "./theme-types";
import {
  applyRuntimeThemeStyles,
  getRuntimeTheme,
  getThemeDefinition,
  isBuiltinThemeId,
  isKnownThemeId,
  listRuntimeThemeEntries,
  registerRuntimeTheme,
  themeHasDark,
  type ThemeListing,
} from "./runtime-core";

export { applyRuntimeThemeStyles, getThemeDefinition, isKnownThemeId, themeHasDark };
export type { ThemeListing };

export type RegisterThemeResult =
  | { ok: true; id: string }
  | { ok: false; errors: string[] };

let builtinCache: Record<string, ResolvedTheme> | null = null;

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

function listingOf(
  theme: Pick<ThemeDefinition, "id" | "label" | "description"> & { hasDark: boolean },
  builtin: boolean,
): ThemeListing {
  return {
    id: theme.id,
    label: theme.label,
    description: theme.description,
    hasDark: theme.hasDark,
    builtin,
  };
}

/** Built-ins in picker order, then registered runtime themes. */
export function listThemes(): ThemeListing[] {
  const builtins = builtinThemes();
  // A ResolvedTheme carries `dark` (its dark roles or null); the listing wants
  // `hasDark`, exactly as the pre-split runtime computed it here.
  const listing = THEME_IDS.map((id) =>
    listingOf({ ...builtins[id], hasDark: builtins[id].dark !== null }, true),
  );
  for (const entry of listRuntimeThemeEntries()) listing.push(listingOf(entry.definition, false));
  return listing;
}

/**
 * Validates theme JSON, compiles it and registers the result. A theme that
 * fails validation, or whose compiled output cannot be built, is not
 * registered and nothing changes. Re-registering an id replaces it; if that
 * theme is the one applied, its style is refreshed.
 */
export function registerTheme(json: unknown): RegisterThemeResult {
  const result = validateTheme(json, { builtins: builtinThemes(), reservedIds: [...THEME_IDS] });
  if (!result.ok) return { ok: false, errors: result.errors };
  const theme = result.theme;
  try {
    const css = themeCss(theme, { isDefault: false });
    const light = compileTheme(theme, "light");
    const dark = theme.dark ? compileTheme(theme, "dark") : null;
    const definition: ThemeDefinition = {
      id: theme.id,
      label: theme.label,
      description: theme.description,
      colorScheme: "light",
      roles: theme.roles,
      cssVars: light.cssVars,
      fonts: theme.fonts,
      scale: theme.scale,
      // The validator guarantees the shape; its pagePattern is the wider JSDoc form.
      shape: theme.shape as ThemeDefinition["shape"],
      hasDark: theme.dark !== null,
      dark:
        theme.dark && dark ? { roles: theme.dark.roles, cssVars: dark.cssVars } : null,
    };
    registerRuntimeTheme({
      definition,
      css,
      antdLight: light.antdConfig,
      antdDark: dark?.antdConfig ?? null,
    });
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : String(error)] };
  }
  return { ok: true, id: theme.id };
}

/**
 * antd ThemeConfig tokens for a theme in a mode: built-ins from the generated
 * ANTD_THEMES, runtime themes use the configs compiled at registration. A
 * light-only theme returns its light config for dark. Returns null for an
 * unknown id.
 */
export function getAntdTokens(id: string, mode: ResolvedMode): object | null {
  if (isBuiltinThemeId(id)) {
    const entry = ANTD_THEMES[id as ThemeId];
    return mode === "dark" && entry.dark ? entry.dark : entry.light;
  }
  const entry = getRuntimeTheme(id);
  if (!entry) return null;
  const effective: ResolvedMode = mode === "dark" && entry.antdDark ? "dark" : "light";
  return effective === "dark" ? entry.antdDark : entry.antdLight;
}

/**
 * CSS custom properties for a scoped element that shows `id` in `mode`. The
 * design preview uses these instead of applyRuntimeThemeStyles: that writes
 * `:root[data-theme=.]` rules, which reach only the document root, so a scoped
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
