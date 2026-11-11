/**
 * Theme and colour-mode preference persistence.
 *
 * The theme list is generated from shared/design/themes/*.theme.json (see
 * shared/design/generated/tokens.ts). Any stored value that is not a known theme
 * id (the old light/dark/glass/snow values)
 * resolves to the default, so stale localStorage and settings rows cannot tint
 * the app.
 *
 * Colour mode (light | dark | system) is a separate preference. The resolved
 * mode is written to <html data-mode> and style.colorScheme. A theme without a
 * dark set always resolves to light.
 */

import { browserStorage } from "@/shared/storage";
import {
  DEFAULT_THEME_ID,
  THEME_IDS as GENERATED_THEME_IDS,
  type ThemeId,
} from "@/shared/design/generated/tokens";
import {
  applyRuntimeThemeStyles,
  isKnownThemeId,
  themeHasDark,
} from "@/shared/design/runtime";
import type { ResolvedMode } from "@/shared/design/theme-types";

/** A theme id: a built-in, or a theme registered at runtime. */
export type Theme = string;

export const THEME_STORAGE_KEY = "mytutoros-theme";
export const COLOR_MODE_STORAGE_KEY = "mytutoros-color-mode";
export const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";

export type ColorMode = "light" | "dark" | "system";
const DEFAULT_COLOR_MODE: ColorMode = "light";

/**
 * Product mode (NEXT_PUBLIC_PRODUCT_ONLY, set in next.config.js) gates which
 * routes are served; it no longer changes the theme set. Kept because tests and
 * the shell still read it.
 */
export function isProductMode(): boolean {
  return process.env.NEXT_PUBLIC_PRODUCT_ONLY === "1";
}

/** Every built-in theme id a stored preference or a settings sync may carry. */
export const THEME_IDS: readonly Theme[] = GENERATED_THEME_IDS;

/** Theme tiles the appearance picker offers: the built-in themes, in picker order. */
export function appearanceThemeIds(
  _productMode: boolean = isProductMode(),
): readonly ThemeId[] {
  return GENERATED_THEME_IDS;
}

/** Resolve any stored value to a theme that exists: a built-in or a registered runtime theme. */
export function normalizeTheme(value: unknown): Theme {
  return typeof value === "string" && isKnownThemeId(value) ? value : DEFAULT_THEME_ID;
}

type ThemeChangeListener = (theme: Theme) => void;
const themeListeners = new Set<ThemeChangeListener>();

export function subscribeToThemeChanges(listener: ThemeChangeListener): () => void {
  themeListeners.add(listener);
  return () => themeListeners.delete(listener);
}

/** The stored theme, or null when the browser has no preference yet. */
export function getStoredTheme(): Theme | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = browserStorage.readRaw("local", THEME_STORAGE_KEY);
    if (typeof stored === "string" && stored.length > 0) return normalizeTheme(stored);
  } catch {
    // localStorage may be disabled
  }
  return null;
}

export function saveThemeToStorage(theme: Theme): boolean {
  if (typeof window === "undefined") return false;
  try {
    return browserStorage.writeRaw("local", THEME_STORAGE_KEY, theme);
  } catch {
    return false;
  }
}

/** The default theme, used when no preference exists. */
export function getSystemTheme(): Theme {
  return DEFAULT_THEME_ID;
}

/** Apply a theme to <html> without persisting it. Installs or removes a runtime theme's style and sets the resolved mode from the stored preference. */
export function applyThemeToDocument(theme: string): void {
  if (typeof document === "undefined") return;
  const id = normalizeTheme(theme);
  const html = document.documentElement;

  html.classList.remove("dark", "theme-glass", "theme-snow");
  html.classList.add("theme-mytutor");
  if (html.dataset) html.dataset.theme = id;
  applyRuntimeThemeStyles(id);
  applyModeToDocument(resolveMode(getStoredColorMode(), id, systemPrefersDark()));
}

/** Initialize from storage (default when absent) and persist the resolution. */
export function initializeTheme(): Theme {
  const theme = getStoredTheme() ?? getSystemTheme();
  applyThemeToDocument(theme);
  saveThemeToStorage(theme);
  return theme;
}

/** Apply and persist a theme, then notify subscribers. Accepts legacy values. */
export function setTheme(theme: string): void {
  const next = normalizeTheme(theme);
  applyThemeToDocument(next);
  saveThemeToStorage(next);
  notifyThemeChange(next);
}

function notifyThemeChange(theme: Theme): void {
  themeListeners.forEach(listener => listener(theme));
}

/** Any value a stored or submitted mode may carry resolves to light, dark or system. */
export function normalizeColorMode(value: unknown): ColorMode {
  return value === "dark" || value === "system" ? value : DEFAULT_COLOR_MODE;
}

/** The stored colour mode, or null when the browser has none (or an unknown value). */
export function readStoredColorMode(): ColorMode | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = browserStorage.readRaw("local", COLOR_MODE_STORAGE_KEY);
    return raw === "light" || raw === "dark" || raw === "system" ? raw : null;
  } catch {
    return null;
  }
}

/** The stored colour mode. Defaults to light when absent or unknown. */
export function getStoredColorMode(): ColorMode {
  return readStoredColorMode() ?? DEFAULT_COLOR_MODE;
}

function saveColorModeToStorage(mode: ColorMode): boolean {
  if (typeof window === "undefined") return false;
  try {
    return browserStorage.writeRaw("local", COLOR_MODE_STORAGE_KEY, mode);
  } catch {
    return false;
  }
}

type ColorModeChangeListener = (mode: ColorMode) => void;
const colorModeListeners = new Set<ColorModeChangeListener>();

export function subscribeToColorModeChanges(listener: ColorModeChangeListener): () => void {
  colorModeListeners.add(listener);
  return () => {
    colorModeListeners.delete(listener);
  };
}

/** Whether the OS currently prefers a dark colour scheme. False when it cannot tell. */
export function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(SYSTEM_DARK_QUERY).matches;
}

/**
 * Listens for OS colour-scheme changes. Returns the unsubscribe function.
 * Safari before 14 has no MediaQueryList.addEventListener, only the deprecated
 * addListener pair, so that pair is the fallback.
 */
export function subscribeToSystemScheme(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => undefined;
  }
  const query = window.matchMedia(SYSTEM_DARK_QUERY);
  if (typeof query.addEventListener === "function") {
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
  }
  query.addListener(listener);
  return () => query.removeListener(listener);
}

/**
 * The mode a theme paints in. A theme without a dark set always resolves to
 * light. System follows the OS preference.
 */
export function resolveMode(mode: ColorMode, themeId: string, prefersDark: boolean): ResolvedMode {
  if (!themeHasDark(themeId)) return "light";
  const effective = normalizeColorMode(mode);
  if (effective === "dark") return "dark";
  if (effective === "system") return prefersDark ? "dark" : "light";
  return "light";
}

/** Writes the resolved mode to <html>: data-mode and style.colorScheme. */
export function applyModeToDocument(resolved: ResolvedMode): void {
  if (typeof document === "undefined") return;
  const html = document.documentElement;
  if (html.dataset) html.dataset.mode = resolved;
  if (html.style) html.style.colorScheme = resolved;
}

/** Stores the mode, applies it to the current theme and notifies subscribers. */
export function setColorMode(mode: ColorMode): void {
  const next = normalizeColorMode(mode);
  saveColorModeToStorage(next);
  const themeId = getStoredTheme() ?? getSystemTheme();
  applyModeToDocument(resolveMode(next, themeId, systemPrefersDark()));
  colorModeListeners.forEach(listener => listener(next));
}
