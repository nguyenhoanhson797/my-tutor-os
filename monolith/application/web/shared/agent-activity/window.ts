/**
 * The drawer's render window (memo §8): a window of 150 rows, extended by a
 * sentinel that asks for more as it comes into view. No virtualization library
 * is installed — the memo's one candidate (`@tanstack/react-virtual`, ~6 KB) is
 * only for after a real-data measurement, and it is not added here.
 *
 * The window is a pure slice of the row list: the spec drives 5,000 rows through
 * `windowRows` and asserts the mounted count, so the budget is checked without a
 * DOM.
 */

/** Rows mounted at once. The memo fixes this at 150. */
export const WINDOW_SIZE = 150;

/** Extra rows revealed per sentinel hit. */
export const WINDOW_STEP = 150;

export interface RowWindow<T> {
  /** The rows to mount, in order. */
  visible: readonly T[];
  /** Rows below the window that are not mounted. */
  hidden: number;
  /** The slice's offset in the full list; 0 today, kept so a scrolled window can name it. */
  offset: number;
}

/** The window for a list at `limit`, clamped so a shrinking list never shows more than it has. */
export function windowRows<T>(rows: readonly T[], limit: number = WINDOW_SIZE): RowWindow<T> {
  const size = Math.max(1, Math.floor(limit));
  const visible = rows.slice(0, size);
  return { visible, hidden: Math.max(0, rows.length - visible.length), offset: 0 };
}

/** The next window size after the sentinel fires; never beyond the list, never shrinking. */
export function nextWindowSize(current: number, total: number): number {
  return Math.min(total, Math.max(current, WINDOW_SIZE) + WINDOW_STEP);
}
