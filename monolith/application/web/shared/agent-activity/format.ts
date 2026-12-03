/**
 * The drawer's small formatters, kept out of the row model so both the model and
 * the components can use them without a cycle. They are pure and locale-aware;
 * nothing here holds state.
 */

/** `HH:MM:SS` in the viewer's locale and zone, or "" when the string is not a date. */
export function formatClock(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(locale || "en", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).format(date);
  } catch {
    return "";
  }
}

/** The event time to the millisecond, as the mock's detail meta shows it. */
export function formatClockMs(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(locale || "en", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      fractionalSecondDigits: 3,
      hourCycle: "h23",
    }).format(date);
  } catch {
    return formatClock(iso, locale);
  }
}

/** `2.4 s` from the span pair, or the tool's own `ms`. */
export function spanDurationMs(
  startedAt: string | undefined,
  finishedAt: string | undefined,
): number | null {
  if (!startedAt || !finishedAt) return null;
  const start = new Date(startedAt).getTime();
  const end = new Date(finishedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return end - start;
}

/** A payload/result value as the mock's `<pre>`: pretty JSON when structured, text otherwise. */
export function prettyValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** The number the header shows: `"7"`, `"5,000"`, `"5000+"` as the adapter sent it. */
export function formatTotal(total: number | `${number}+`, locale: string): string {
  if (typeof total === "string") {
    const numeric = Number.parseInt(total, 10);
    if (!Number.isFinite(numeric)) return total;
    return `${whole(numeric, locale)}+`;
  }
  return whole(total, locale);
}

function whole(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale || "en").format(value);
  } catch {
    return String(value);
  }
}

/** A timestamp normalised to ISO, or the raw string when it cannot be parsed. */
export function isoOrRaw(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toISOString();
}
