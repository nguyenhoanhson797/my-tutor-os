/**
 * Remembered side-panel state for the course builder. Plain functions so the
 * storage rules are testable without a DOM: every read and write tolerates a
 * missing, blocked or full store and falls back to the defaults.
 */

export interface BuilderPanelPrefs {
  /** Left column: the block library or the course structure. */
  outline: boolean;
  /** Right column: block settings or lesson settings. */
  settings: boolean;
}

export const DEFAULT_PANEL_PREFS: BuilderPanelPrefs = { outline: true, settings: true };

/** One key per signed-in learner, so a shared browser keeps each person's layout. */
export function panelPrefsKey(userId: string | null | undefined): string {
  return `mytutoros.studio.builderPanels.${userId || "anonymous"}`;
}

/** `window.localStorage` throws on access when the browser blocks site data. */
export function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readPanelPrefs(storage: Storage | null, key: string): BuilderPanelPrefs {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return DEFAULT_PANEL_PREFS;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT_PANEL_PREFS;
    const record = parsed as Record<string, unknown>;
    return {
      outline: typeof record.outline === "boolean" ? record.outline : DEFAULT_PANEL_PREFS.outline,
      settings: typeof record.settings === "boolean" ? record.settings : DEFAULT_PANEL_PREFS.settings,
    };
  } catch {
    return DEFAULT_PANEL_PREFS;
  }
}

/** Returns false when the choice could not be kept; the page still works for this visit. */
export function writePanelPrefs(storage: Storage | null, key: string, prefs: BuilderPanelPrefs): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}
