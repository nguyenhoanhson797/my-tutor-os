"use client";

import { useEffect, useState } from "react";

import { platformFetch } from "@/shared/api/platform";
import { reduceActivityEvents, type ChatActivityItem } from "./activity";
import { readQuizCard, readQuizResult } from "./quiz";
import type { ChatQuiz, QuizResult } from "./quiz";

/**
 * Old turns, rebuilt from what the server already stores.
 *
 * Two shapes exist and both end in the same reducer:
 * - a view that carries a persisted activity payload (read defensively; no
 *   contract field is assumed), and
 * - a turn that only knows its `task_id`. Its own append-only event log is the
 *   record of what happened, so the same `/agent/tasks/{id}/events` endpoint
 *   that the poll fallback reads rebuilds the timeline — and, for a lesson turn,
 *   the quiz card it presented and the grades it produced. The stored lesson
 *   thread view carries neither, so the log is the only place they survive a reload.
 *
 * A turn the backend stores as text only returns no rows, and the surface
 * renders its answer cleanly.
 */

interface EventsPage {
  events?: unknown;
  next_seq?: number;
  done?: boolean;
}

/** What a turn's stored log carries that the chat draws as its own components. */
export interface StoredTaskEvents {
  /** The turn's tool rows, reasoning and status lines. */
  activity: ChatActivityItem[];
  /** The quiz card this turn presented, from its own `quiz` event. */
  quiz?: ChatQuiz;
  /** The grades this turn produced, for cards that may sit in an earlier turn. */
  results: QuizResult[];
}

const EMPTY: StoredTaskEvents = { activity: [], results: [] };

/** Pages a long turn may span before we stop asking; a finished turn needs one. */
const MAX_PAGES = 20;

const cache = new Map<string, StoredTaskEvents>();
const inFlight = new Map<string, Promise<StoredTaskEvents>>();

/** A persisted payload on a stored view, when one is present. */
export function activityFrom(payload: unknown): ChatActivityItem[] | undefined {
  if (!Array.isArray(payload)) return undefined;
  const items = reduceActivityEvents(payload);
  return items.length ? items : undefined;
}

/** The quiz and grade events of one log, beside its activity rows. */
function toStoredTaskEvents(events: unknown[]): StoredTaskEvents {
  let quiz: ChatQuiz | undefined;
  const results: QuizResult[] = [];
  for (const event of events) {
    if (!event || typeof event !== "object") continue;
    const { type, payload } = event as { type?: unknown; payload?: unknown };
    if (type === "quiz") {
      const card = readQuizCard(payload);
      if (card) quiz = { card };
    } else if (type === "quiz_result") {
      const result = readQuizResult(payload);
      if (result) results.push(result);
    }
  }
  return { activity: reduceActivityEvents(events), ...(quiz ? { quiz } : {}), results };
}

async function readPages(taskId: string): Promise<unknown[]> {
  const events: unknown[] = [];
  let after = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await platformFetch<EventsPage>(
      `/agent/tasks/${encodeURIComponent(taskId)}/events?after_seq=${after}`,
    );
    if (!Array.isArray(result?.events)) break;
    events.push(...result.events);
    if (result.done !== false) break;
    const next = typeof result.next_seq === "number" ? result.next_seq : after;
    if (next <= after) break;
    after = next;
  }
  return events;
}

/**
 * The stored events of one task: activity, the quiz card it presented and the grades it
 * produced. Resolves empty rows when the log has none.
 */
export async function readStoredTaskEvents(taskId: string): Promise<StoredTaskEvents> {
  const cached = cache.get(taskId);
  if (cached) return cached;
  const pending = inFlight.get(taskId);
  if (pending) return pending;
  const request = readPages(taskId)
    .then(events => {
      const stored = toStoredTaskEvents(events);
      cache.set(taskId, stored);
      return stored;
    })
    // A failed read is not the same as an empty log: leave it uncached so a
    // later mount can try again.
    .catch(() => EMPTY)
    .finally(() => {
      inFlight.delete(taskId);
    });
  inFlight.set(taskId, request);
  return request;
}

/** Test seam: the cache belongs to the module, not to one mount. */
export function resetStoredActivityCache() {
  cache.clear();
  inFlight.clear();
}

/**
 * The stored events of several turns, keyed by task id, read together. A lesson thread
 * needs every turn's log at once: the quiz card comes from the turn that presented it,
 * while its `quiz_result` arrives on the turn that graded it.
 *
 * Logs are kept as they arrive and never dropped, so appending a turn to the thread does
 * not take the earlier cards off screen while only the new log is read.
 */
export function useStoredTaskEventsFor(
  taskIds: readonly string[],
): Record<string, StoredTaskEvents> {
  const [events, setEvents] = useState<Record<string, StoredTaskEvents>>({});
  // Only the ids whose log is not here yet are read: the entry is keyed by id, so a new turn
  // reads its own log and every turn already loaded keeps its own.
  const missing = taskIds.filter(id => !events[id]);
  const key = missing.join("\n");

  useEffect(() => {
    const ids = key ? key.split("\n") : [];
    if (!ids.length) return;
    let active = true;
    void Promise.all(
      ids.map(async id => [id, await readStoredTaskEvents(id)] as const),
    ).then(
      pairs => {
        if (active) setEvents(previous => ({ ...previous, ...Object.fromEntries(pairs) }));
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [key]);

  const current: Record<string, StoredTaskEvents> = {};
  for (const id of taskIds) if (events[id]) current[id] = events[id];
  return current;
}
