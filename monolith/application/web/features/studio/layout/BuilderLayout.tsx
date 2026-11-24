"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { matchesShortcut, SHORTCUTS } from "@/shared/ui/shortcuts";
import {
  browserStorage,
  DEFAULT_PANEL_PREFS,
  panelPrefsKey,
  readPanelPrefs,
  writePanelPrefs,
  type BuilderPanelPrefs,
} from "./builderLayoutPrefs";

export interface BuilderLayoutValue {
  /** Whether the left column (block library / structure) is open. */
  outlineOpen: boolean;
  /** Whether the right column (settings) is open. */
  settingsOpen: boolean;
  /** Focus mode hides both panels and the build strip; the bar and canvas stay. */
  focus: boolean;
  toggleOutline: () => void;
  toggleSettings: () => void;
  toggleFocus: () => void;
}

const NOOP = () => undefined;

/** Used when a panel renders outside the provider (tests, previews): defaults, no memory. */
const FALLBACK: BuilderLayoutValue = {
  outlineOpen: DEFAULT_PANEL_PREFS.outline,
  settingsOpen: DEFAULT_PANEL_PREFS.settings,
  focus: false,
  toggleOutline: NOOP,
  toggleSettings: NOOP,
  toggleFocus: NOOP,
};

const BuilderLayoutContext = createContext<BuilderLayoutValue>(FALLBACK);

/** Focus is a live focus on the builder, so Esc is only claimed when no popup has focus. */
function focusIsInPopup(): boolean {
  const active = typeof document === "undefined" ? null : document.activeElement;
  return !!active?.closest?.('[role="dialog"], [role="menu"], [role="listbox"], .ant-popover, .ant-dropdown');
}

/**
 * Builder panel state for one course studio. Open/closed per panel is remembered
 * per signed-in learner in localStorage; focus mode is not (it is a visit-only
 * choice). Ctrl+. toggles focus and Esc leaves it while the builder is showing.
 */
export function BuilderLayoutProvider({
  userId,
  active,
  children,
}: {
  userId: string | null | undefined;
  /** The keyboard shortcuts only act while the builder tab is on screen. */
  active: boolean;
  children: ReactNode;
}) {
  const key = panelPrefsKey(userId);
  const [prefs, setPrefs] = useState<BuilderPanelPrefs>(DEFAULT_PANEL_PREFS);
  const [focus, setFocus] = useState(false);

  // Read after mount so the server and first client render agree.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the browser store is the external system this state mirrors
    setPrefs(readPanelPrefs(browserStorage(), key));
  }, [key]);

  const update = useCallback(
    (next: BuilderPanelPrefs) => {
      setPrefs(next);
      writePanelPrefs(browserStorage(), key, next);
    },
    [key],
  );

  const toggleOutline = useCallback(
    () => update({ ...prefs, outline: !prefs.outline }),
    [prefs, update],
  );
  const toggleSettings = useCallback(
    () => update({ ...prefs, settings: !prefs.settings }),
    [prefs, update],
  );
  const toggleFocus = useCallback(() => setFocus(value => !value), []);

  useEffect(() => {
    if (!active) return;
    function onKeyDown(event: KeyboardEvent) {
      if (matchesShortcut(event, SHORTCUTS.builderFocus)) {
        event.preventDefault();
        setFocus(value => !value);
        return;
      }
      if (event.key === "Escape" && !event.defaultPrevented && !focusIsInPopup()) {
        setFocus(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active]);

  const value = useMemo<BuilderLayoutValue>(
    () => ({
      outlineOpen: prefs.outline,
      settingsOpen: prefs.settings,
      focus,
      toggleOutline,
      toggleSettings,
      toggleFocus,
    }),
    [prefs.outline, prefs.settings, focus, toggleOutline, toggleSettings, toggleFocus],
  );

  return <BuilderLayoutContext.Provider value={value}>{children}</BuilderLayoutContext.Provider>;
}

export function useBuilderLayout(): BuilderLayoutValue {
  return useContext(BuilderLayoutContext);
}
