/**
 * Lightweight theme runtime for the root shell path.
 *
 * The shell needs to know which theme ids exist, whether a built-in has a dark
 * set, read the active ThemeDefinition, and install a registered runtime
 * theme's stylesheet. It must not download the theme validator, compiler,
 * generated antd themes or the raw built-in theme sources; those stay in
 * `runtime.ts`, which validates and compiles a theme and registers the compiled
 * entry here.
 *
 * Imports only the generated token definitions (no antd, no `./source`
 * modules), so a shell route that reads a theme never pulls the theme engine
 * into its first paint. The DOM is touched only inside functions that run in
 * the browser (guarded by `typeof document`).
 */

import { THEMES, THEME_IDS, type ThemeDefinition, type ThemeId } from "./generated/tokens";

const STYLE_ID = "mt-runtime-theme";

export type ThemeListing = {
  id: string;
  label: string;
  description: string;
  hasDark: boolean;
  builtin: boolean;
};

/**
 * A validated runtime theme, compiled once at registration by `runtime.ts`.
 * Holding the rendered definition and stylesheet keeps this module free of the
 * validator and compiler.
 */
export type RuntimeThemeEntry = {
  definition: ThemeDefinition;
  css: string;
  antdLight: object;
  antdDark: object | null;
};

const runtimeThemes = new Map<string, RuntimeThemeEntry>();
let activeRuntimeId: string | null = null;

export function isBuiltinThemeId(id: string): id is ThemeId {
  return (THEME_IDS as readonly string[]).includes(id);
}

/** True for a built-in id or a theme registered with registerTheme. */
export function isKnownThemeId(id: string): boolean {
  return isBuiltinThemeId(id) || runtimeThemes.has(id);
}

/** True when the theme has a dark colour set. Unknown ids have none. */
export function themeHasDark(id: string): boolean {
  if (isBuiltinThemeId(id)) return THEMES[id].hasDark;
  return runtimeThemes.get(id)?.definition.hasDark ?? false;
}

/**
 * The ThemeDefinition for a theme id. Built-ins come from the generated THEMES;
 * runtime themes use the definition compiled when they were registered.
 */
export function getThemeDefinition(id: string): ThemeDefinition | null {
  if (isBuiltinThemeId(id)) return THEMES[id];
  return runtimeThemes.get(id)?.definition ?? null;
}

/**
 * Makes a registered runtime theme's CSS the one installed theme style. For a
 * built-in or unknown id it removes the style by id from the document, whichever
 * module instance installed it, so a stray element (HMR, a second instance)
 * cannot survive a switch to a built-in.
 */
export function applyRuntimeThemeStyles(id: string): void {
  if (typeof document === "undefined") return;
  const entry = runtimeThemes.get(id);
  if (!entry) {
    document.getElementById(STYLE_ID)?.remove();
    activeRuntimeId = null;
    return;
  }
  document.getElementById(STYLE_ID)?.remove();
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = entry.css;
  document.head.appendChild(style);
  activeRuntimeId = entry.definition.id;
}

/** Stores a compiled runtime theme; refreshes the stylesheet when it is active. */
export function registerRuntimeTheme(entry: RuntimeThemeEntry): void {
  runtimeThemes.set(entry.definition.id, entry);
  if (activeRuntimeId === entry.definition.id) applyRuntimeThemeStyles(entry.definition.id);
}

export function getRuntimeTheme(id: string): RuntimeThemeEntry | null {
  return runtimeThemes.get(id) ?? null;
}

export function listRuntimeThemeEntries(): RuntimeThemeEntry[] {
  return [...runtimeThemes.values()];
}
