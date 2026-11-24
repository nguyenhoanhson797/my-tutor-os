/**
 * Remembered side-panel state for the course builder. Plain functions so the
 * storage rules are testable without a DOM: every read and write tolerates a
 * missing, blocked or full store and falls back to the layout defaults.
 */

export interface BuilderPanelPrefs {
  /** Left column: the block library or the course structure. */
  outline: boolean;
  /** Right column: block settings or lesson settings. */
  settings: boolean;
}

/**
 * The open state a panel starts in when nothing is remembered yet. The left
 * column opens from 1024px, the right one only from 1440px, where it is a column
 * rather than an overlay that would cover the canvas.
 */
export function defaultPanelPrefs(layout: { wide: boolean; xl: boolean }): BuilderPanelPrefs {
  return { outline: layout.wide, settings: layout.xl };
}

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

/** The saved choice, or null when nothing usable is stored. Missing fields stay missing. */
export function readPanelPrefs(storage: Storage | null, key: string): Partial<BuilderPanelPrefs> | null {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    const prefs: Partial<BuilderPanelPrefs> = {};
    if (typeof record.outline === "boolean") prefs.outline = record.outline;
    if (typeof record.settings === "boolean") prefs.settings = record.settings;
    return prefs;
  } catch {
    return null;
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
