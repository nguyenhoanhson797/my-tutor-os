import type { LearningProfileView } from "./types";

/** The learner's zone comes from the learning profile (planner preferences). */
export function timeZoneOf(profile: LearningProfileView | null): string | undefined {
  const zone = profile?.preferences?.time_zone;
  return typeof zone === "string" && zone.trim() ? zone.trim() : undefined;
}

function safeFormat(options: Intl.DateTimeFormatOptions, locale: string): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat(locale || "en", options);
  } catch {
    return new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" });
  }
}

export function hourInZone(now: Date, zone?: string): number {
  const value = safeFormat({ hour: "numeric", hourCycle: "h23", timeZone: zone }, "en").format(now);
  const hour = Number.parseInt(value, 10);
  return Number.isFinite(hour) ? hour : 0;
}

/** Morning before noon, afternoon until 18:00, evening after. */
export function greetingKey(hour: number): "Good morning" | "Good afternoon" | "Good evening" {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function formatLongDate(now: Date, zone: string | undefined, locale: string): string {
  return safeFormat(
    { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: zone },
    locale,
  ).format(now);
}

export function formatDateTime(iso: string, zone: string | undefined, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return safeFormat(
    { month: "short", day: "numeric", year: "numeric", timeZone: zone },
    locale,
  ).format(date);
}

/**
 * The server already bucketed activity dates in the learner's zone. Render the
 * calendar date itself, without shifting it through another zone.
 */
export function weekdayLabel(date: string, locale: string): string {
  const [year, month, day] = date.split("-").map(Number);
  if (!year || !month || !day) return date;
  const value = new Date(Date.UTC(year, month - 1, day, 12));
  return safeFormat({ weekday: "short", timeZone: "UTC" }, locale).format(value);
}

/** Calendar date (YYYY-MM-DD) at the learner's zone, for planner actions. */
export function dateKeyInZone(now: Date, zone?: string): string {
  return safeFormat(
    { year: "numeric", month: "2-digit", day: "2-digit", timeZone: zone },
    "en-CA",
  ).format(now);
}

export function addDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + days, 12));
  return value.toISOString().slice(0, 10);
}
