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

export interface LessonLayoutValue {
  /** The outline is a column from 1024px and a drawer below. */
  outlineOpen: boolean;
  /** The tutor is a column from 1440px and an overlay drawer below. */
  chatOpen: boolean;
  /** Focus mode hides both panels; the compact bar and the lesson stay. */
  focus: boolean;
  /** True while the open panel is an overlay, so it must trap focus. */
  outlineDrawer: boolean;
  chatDrawer: boolean;
  toggleOutline: () => void;
  toggleChat: () => void;
  toggleFocus: () => void;
}

type Drawer = "outline" | "chat";

const WIDE = "(min-width: 1024px)";
const XL = "(min-width: 1440px)";

function matchesQuery(query: string): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(query).matches
  );
}

function subscribeTo(query: string) {
  return (onChange: () => void) => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return () => undefined;
    }
    const list = window.matchMedia(query);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  };
}

const subscribeWide = subscribeTo(WIDE);
const subscribeXl = subscribeTo(XL);

/** Server and first client render use the narrow layout, so no panel flashes open. */
function useMediaFlag(subscribe: (onChange: () => void) => () => void, query: string): boolean {
  return useSyncExternalStore(subscribe, () => matchesQuery(query), () => false);
}

const NOOP = () => undefined;

/** Used when a panel renders outside the provider (tests, previews): desktop defaults. */
const FALLBACK: LessonLayoutValue = {
  outlineOpen: true,
  chatOpen: true,
  focus: false,
  outlineDrawer: false,
  chatDrawer: false,
  toggleOutline: NOOP,
  toggleChat: NOOP,
  toggleFocus: NOOP,
};

const LessonLayoutContext = createContext<LessonLayoutValue>(FALLBACK);

/** Esc only leaves focus while no popup owns the keyboard. */
function focusIsInPopup(): boolean {
  const active = typeof document === "undefined" ? null : document.activeElement;
  // The player's own drawers are dialogs and still close on Escape, so only
  // transient menus and popovers keep the shortcut from firing.
  return !!active?.closest?.('[role="menu"], [role="listbox"], .ant-popover, .ant-dropdown');
}

/**
 * Panel state for one lesson player. From 1024px the outline is a column and
 * from 1440px the tutor is one; below those breakpoints they are drawers that
 * open on demand. Focus mode (Ctrl+. or the bar button) hides both and Esc
 * restores them, matching the course builder's focus treatment.
 *
 * The player does not remember panel choices: a lesson is a single sitting and
 * its breakpoint defaults are the useful ones, unlike the studio's long
 * authoring sessions.
 */
export function LessonLayoutProvider({ children }: { children: ReactNode }) {
  const wide = useMediaFlag(subscribeWide, WIDE);
  const xl = useMediaFlag(subscribeXl, XL);
  const [outlineWant, setOutlineWant] = useState<boolean | null>(null);
  const [chatWant, setChatWant] = useState<boolean | null>(null);
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [focus, setFocus] = useState(false);

  const outlineOpen = wide ? (outlineWant ?? true) : drawer === "outline";
  const chatOpen = xl ? (chatWant ?? true) : drawer === "chat";

  const toggleOutline = useCallback(() => {
    if (wide) setOutlineWant(!outlineOpen);
    else setDrawer(current => (current === "outline" ? null : "outline"));
  }, [wide, outlineOpen]);

  const toggleChat = useCallback(() => {
    if (xl) setChatWant(!chatOpen);
    else setDrawer(current => (current === "chat" ? null : "chat"));
  }, [xl, chatOpen]);

  const toggleFocus = useCallback(() => {
    setDrawer(null);
    setFocus(value => !value);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (matchesShortcut(event, SHORTCUTS.lessonFocus)) {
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
  }, []);

  const value = useMemo<LessonLayoutValue>(
    () => ({
      outlineOpen,
      chatOpen,
      focus,
      outlineDrawer: !wide,
      chatDrawer: !xl,
      toggleOutline,
      toggleChat,
      toggleFocus,
    }),
    [outlineOpen, chatOpen, focus, wide, xl, toggleOutline, toggleChat, toggleFocus],
  );

  return <LessonLayoutContext.Provider value={value}>{children}</LessonLayoutContext.Provider>;
}

export function useLessonLayout(): LessonLayoutValue {
  return useContext(LessonLayoutContext);
}
