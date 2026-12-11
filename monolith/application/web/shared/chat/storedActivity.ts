import { reduceActivityEvents, type ChatActivityItem } from "./activity";

/**
 * A stored turn's timeline, as a home view carries it.
 *
 * `activityFrom` reduces a raw event payload on a home view; the home view sends no rows today.
 * Lesson turns carry server-reduced rows instead, mapped by `useLessonThread` where they are read.
 */

/** A persisted event payload on a home view, when one is present. */
export function activityFrom(payload: unknown): ChatActivityItem[] | undefined {
  if (!Array.isArray(payload)) return undefined;
  const items = reduceActivityEvents(payload);
  return items.length ? items : undefined;
}
