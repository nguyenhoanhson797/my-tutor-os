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
  applyThemeToDocument,
  getStoredColorMode,
  getStoredTheme,
  resolveMode,
  setColorMode as applyColorModePreference,
  setTheme as applyThemePreference,
  subscribeToColorModeChanges,
  subscribeToThemeChanges,
  SYSTEM_DARK_QUERY,
  systemPrefersDark,
  type ColorMode,
} from "@/lib/theme";

import { DEFAULT_THEME_ID, THEMES, type ThemeDefinition } from "./generated/tokens";
import { getThemeDefinition } from "./runtime";
import type { ResolvedMode } from "./theme-types";

interface ThemeContextValue {
  /** Active theme definition (roles, css vars, metadata). */
  theme: ThemeDefinition;
  themeId: string;
  themes: readonly ThemeDefinition[];
  setTheme: (themeId: string) => void;
  /** The learner's preference: light, dark or match the system. */
  colorMode: ColorMode;
  /** The mode the page paints in. Always light for a theme without a dark set. */
  resolvedMode: ResolvedMode;
  setColorMode: (mode: ColorMode) => void;
  /** Whether the active theme has a dark colour set. */
  supportsDark: boolean;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: THEMES[DEFAULT_THEME_ID],
  themeId: DEFAULT_THEME_ID,
  themes: Object.values(THEMES),
  setTheme: () => undefined,
  colorMode: "light",
  resolvedMode: "light",
  setColorMode: () => undefined,
  supportsDark: THEMES[DEFAULT_THEME_ID].hasDark,
});

const noop = () => undefined;

/**
 * Listens for OS colour-scheme changes. Returns the unsubscribe function.
 * Safari before 14 has no MediaQueryList.addEventListener, only the deprecated
 * addListener pair, so that pair is the fallback.
 */
function subscribeToSystemScheme(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return noop;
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
 * Applies the active theme and colour mode to <html> (data-theme, data-mode,
 * colorScheme) and exposes them to the component tree. The token CSS blocks
 * are keyed on those attributes, so a theme or mode change is an attribute
 * write, not a re-render of feature code.
 *
 * The preferences are owned by lib/theme (localStorage and the app-shell
 * setting). This provider subscribes to the same change events the shell does,
 * so the two never drift. shared must not import the app tree, hence the
 * subscription instead of reading AppShellContext directly.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  // The stored preferences are the external stores. Their server snapshots are
  // the defaults, so hydration matches the server; the attributes are written
  // from storage in the effect below, the same source the inline script read.
  const themeId = useSyncExternalStore(
    subscribeToThemeChanges,
    () => getStoredTheme() ?? DEFAULT_THEME_ID,
    () => DEFAULT_THEME_ID,
  );
  const colorMode = useSyncExternalStore(
    subscribeToColorModeChanges,
    getStoredColorMode,
    () => "light" as const,
  );

  // The OS listener exists only in system mode. Changing mode changes the
  // subscribe identity, so React removes the old listener and adds at most one.
  const subscribeSystem = useCallback(
    (listener: () => void) =>
      colorMode === "system" ? subscribeToSystemScheme(listener) : noop,
    [colorMode],
  );
  const systemDark = useSyncExternalStore(subscribeSystem, systemPrefersDark, () => false);

  const resolvedMode = resolveMode(colorMode, themeId, systemDark);
  const theme = useMemo<ThemeDefinition>(
    () => getThemeDefinition(themeId) ?? THEMES[DEFAULT_THEME_ID],
    [themeId],
  );

  useEffect(() => {
    // Read storage here, not the state above: during hydration the state holds
    // the server defaults, and writing those would repaint light before the
    // stored mode. Storage is what the inline script already applied.
    applyThemeToDocument(getStoredTheme() ?? DEFAULT_THEME_ID);
  }, [themeId, colorMode, systemDark]);

  const setTheme = useCallback((next: string) => {
    applyThemePreference(next);
  }, []);

  const setColorMode = useCallback((mode: ColorMode) => {
    applyColorModePreference(mode);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      themeId: theme.id,
      themes: Object.values(THEMES),
      setTheme,
      colorMode,
      resolvedMode,
      setColorMode,
      supportsDark: theme.hasDark,
    }),
    [theme, setTheme, colorMode, resolvedMode, setColorMode],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
