"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  getStoredTheme,
  setTheme as applyThemePreference,
  subscribeToThemeChanges,
} from "@/lib/theme";

import {
  DEFAULT_THEME_ID,
  THEMES,
  type ThemeDefinition,
  type ThemeId,
} from "./generated/tokens";

interface ThemeContextValue {
  /** Active theme definition (roles, css vars, metadata). */
  theme: ThemeDefinition;
  themeId: ThemeId;
  themes: readonly ThemeDefinition[];
  setTheme: (themeId: ThemeId) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: THEMES[DEFAULT_THEME_ID],
  themeId: DEFAULT_THEME_ID,
  themes: Object.values(THEMES),
  setTheme: () => undefined,
});

/**
 * Applies the active theme to <html data-theme="…"> and exposes it to the
 * component tree. The token CSS blocks are keyed on that attribute, so a theme
 * change is a single attribute write - no React re-render of feature code and
 * no per-theme CSS imports.
 *
 * The preference is owned by lib/theme (localStorage + the app-shell setting),
 * and this provider subscribes to the same change event the shell does, so the
 * two never drift. shared must not import the app tree, hence the subscription
 * instead of reading AppShellContext directly.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  // The stored preference is the external store; lib/theme notifies every
  // subscriber (this provider and AppShellContext) when it changes.
  const themeId = useSyncExternalStore(
    subscribeToThemeChanges,
    () => (getStoredTheme() ?? DEFAULT_THEME_ID) as ThemeId,
    () => DEFAULT_THEME_ID as ThemeId,
  );

  const theme = THEMES[themeId] ?? THEMES[DEFAULT_THEME_ID];

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    root.dataset.theme = theme.id;
    root.classList.remove("dark", "theme-glass", "theme-snow");
    // Legacy class kept for the remaining selectors that still target it.
    root.classList.add("theme-mytutor");
    root.style.colorScheme = theme.colorScheme;
  }, [theme]);

  const setTheme = useCallback((next: ThemeId) => {
    applyThemePreference(next);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      themeId: theme.id as ThemeId,
      themes: Object.values(THEMES),
      setTheme,
    }),
    [theme, setTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
