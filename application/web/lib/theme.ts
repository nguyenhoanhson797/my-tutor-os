/**
 * Theme preference persistence.
 *
 * The theme list is generated from shared/design/source/themes.mjs. Any stored
 * value that is not a current theme id (the old light/dark/glass/snow values)
 * resolves to the default, so stale localStorage and settings rows cannot tint
 * the app.
 */

import { browserStorage } from "@/shared/storage";
import {
  DEFAULT_THEME_ID,
  THEMES,
  THEME_IDS as GENERATED_THEME_IDS,
  type ThemeId,
} from "@/shared/design/generated/tokens";

export type Theme = ThemeId;

export const THEME_STORAGE_KEY = "mytutoros-theme";

/**
 * Product mode (NEXT_PUBLIC_PRODUCT_ONLY, set in next.config.js) gates which
 * routes are served; it no longer changes the theme set. Kept because tests and
 * the shell still read it.
 */
export function isProductMode(): boolean {
  return process.env.NEXT_PUBLIC_PRODUCT_ONLY === "1";
}

/** Every theme id a stored preference or a settings sync may carry. */
export const THEME_IDS: readonly Theme[] = GENERATED_THEME_IDS;

/** Theme tiles the appearance picker offers, in registry order. The high-contrast
 * theme stays in the registry for a later settings/backend rollout; the shipped
 * picker offers the default theme only until the platform settings schema
 * accepts additional ids. */
export function appearanceThemeIds(
  _productMode: boolean = isProductMode(),
): readonly Theme[] {
  return [DEFAULT_THEME_ID];
}

/** Resolve any stored value to a theme that exists today. */
export function normalizeTheme(value: unknown): Theme {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value)
    ? (value as Theme)
    : DEFAULT_THEME_ID;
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

/** Apply a theme to <html> without persisting it. */
export function applyThemeToDocument(theme: string): void {
  if (typeof document === "undefined") return;
  const id = normalizeTheme(theme);
  const html = document.documentElement;

  html.classList.remove("dark", "theme-glass", "theme-snow");
  html.classList.add("theme-mytutor");
  if (html.dataset) html.dataset.theme = id;
  if (html.style) html.style.colorScheme = THEMES[id].colorScheme;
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
