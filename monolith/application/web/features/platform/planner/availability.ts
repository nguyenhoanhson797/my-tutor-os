import type { Profile } from "./types";

/** One editor row. An empty date or missing minutes means the row is not filled in yet. */
export interface AvailabilityRow {
  date: string;
  minutes: number | null;
}

/** One saved day, exactly as the learning-profile API stores and expects it. */
export type AvailabilityDay = Profile["availability"][number];

/** Saved days -> editor rows, in the saved order. */
export function parseAvailability(days: readonly AvailabilityDay[]): AvailabilityRow[] {
  return days.map(({ date, minutes }) => ({ date, minutes }));
}

/**
 * Editor rows -> the `availability` payload. A row with an empty date, or with minutes that are
 * missing, NaN, zero or negative, is left out. The order of the remaining rows is kept.
 */
export function serializeAvailability(rows: readonly AvailabilityRow[]): AvailabilityDay[] {
  return rows.flatMap(({ date, minutes }) =>
    date && minutes !== null && Number.isFinite(minutes) && minutes > 0 ? [{ date, minutes }] : [],
  );
}
