"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { matchesShortcut, SHORTCUTS } from "@/shared/ui/shortcuts";
import {
  browserStorage,
  defaultPanelPrefs,
  panelPrefsKey,
  readPanelPrefs,
  writePanelPrefs,
  type BuilderPanelPrefs,
} from "./builderLayoutPrefs";

export interface BuilderLayoutValue {
  /** Whether the left panel is open: a column from 1024px, a drawer below. */
  outlineOpen: boolean;
  /** Whether the right panel is open: a column from 1440px, an overlay below. */
  settingsOpen: boolean;
  /** Focus mode hides both panels and the build strip; the bar and canvas stay. */
  focus: boolean;
  /**
   * True from 1024px, where the panels are columns. Below it they are drawers
   * opened from the studio bar.
   */
  wide: boolean;
  toggleOutline: () => void;
  toggleSettings: () => void;
  /** Opens the right panel without toggling: a link that targets the inspector asks for it. */
  openSettings: () => void;
  toggleFocus: () => void;
}

type Drawer = "outline" | "settings";

const WIDE = "(min-width: 1024px)";
const XL = "(min-width: 1440px)";

function matchesQuery(query: string): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}

function subscribeTo(query: string) {
  return (onChange: () => void) => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined;
    const list = window.matchMedia(query);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  };
}

const subscribeWide = subscribeTo(WIDE);
const subscribeXl = subscribeTo(XL);

/** Server and first client render use the narrow layout, so no panel flashes open before the window is known. */
function useMediaFlag(subscribe: (onChange: () => void) => () => void, query: string): boolean {
  return useSyncExternalStore(subscribe, () => matchesQuery(query), () => false);
}

const NOOP = () => undefined;

/** Used when a panel renders outside the provider (tests, previews): desktop defaults, no memory. */
const FALLBACK: BuilderLayoutValue = {
  outlineOpen: true,
  settingsOpen: true,
  focus: false,
  wide: true,
  toggleOutline: NOOP,
  toggleSettings: NOOP,
  openSettings: NOOP,
  toggleFocus: NOOP,
};

const BuilderLayoutContext = createContext<BuilderLayoutValue>(FALLBACK);

/** Focus is a live focus on the builder, so Esc is only claimed when no popup has focus. */
function focusIsInPopup(): boolean {
  const active = typeof document === "undefined" ? null : document.activeElement;
  return !!active?.closest?.('[role="dialog"], [role="menu"], [role="listbox"], .ant-popover, .ant-dropdown');
}

/**
 * Builder panel state for one course studio. From 1024px the open state of each
 * panel is remembered per signed-in learner in localStorage; below it the panels
 * are drawers that open on demand and are not remembered. Focus mode is never
 * remembered. Ctrl+. toggles focus and Esc leaves it (and closes a drawer) while
 * the builder is showing.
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
  const wide = useMediaFlag(subscribeWide, WIDE);
  const xl = useMediaFlag(subscribeXl, XL);
  // The saved choice is read after mount, so the server and first client render agree.
  const [stored, setStored] = useState<Partial<BuilderPanelPrefs> | null>(null);
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [focus, setFocus] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the browser store is the external system this state mirrors
    setStored(readPanelPrefs(browserStorage(), key));
  }, [key]);

  const defaults = defaultPanelPrefs({ wide, xl });
  const outlineColumn = stored?.outline ?? defaults.outline;
  const settingsColumn = stored?.settings ?? defaults.settings;

  const commit = useCallback(
    (next: BuilderPanelPrefs) => {
      setStored(next);
      writePanelPrefs(browserStorage(), key, next);
    },
    [key],
  );

  const toggleOutline = useCallback(() => {
    if (wide) commit({ outline: !outlineColumn, settings: settingsColumn });
    else setDrawer(current => (current === "outline" ? null : "outline"));
  }, [wide, outlineColumn, settingsColumn, commit]);

  const toggleSettings = useCallback(() => {
    if (wide) commit({ outline: outlineColumn, settings: !settingsColumn });
    else setDrawer(current => (current === "settings" ? null : "settings"));
  }, [wide, outlineColumn, settingsColumn, commit]);

  const openSettings = useCallback(() => {
    if (wide) {
      if (!settingsColumn) commit({ outline: outlineColumn, settings: true });
    } else {
      setDrawer("settings");
    }
  }, [wide, outlineColumn, settingsColumn, commit]);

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
        setDrawer(null);
        setFocus(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active]);

  const value = useMemo<BuilderLayoutValue>(
    () => ({
      outlineOpen: wide ? outlineColumn : drawer === "outline",
      settingsOpen: wide ? settingsColumn : drawer === "settings",
      focus,
      wide,
      toggleOutline,
      toggleSettings,
      openSettings,
      toggleFocus,
    }),
    [wide, outlineColumn, settingsColumn, drawer, focus, toggleOutline, toggleSettings, openSettings, toggleFocus],
  );

  return <BuilderLayoutContext.Provider value={value}>{children}</BuilderLayoutContext.Provider>;
}

export function useBuilderLayout(): BuilderLayoutValue {
  return useContext(BuilderLayoutContext);
}
