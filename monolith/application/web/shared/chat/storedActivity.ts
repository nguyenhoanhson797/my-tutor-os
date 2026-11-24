"use client";

import { useEffect, useState } from "react";

import { platformFetch } from "@/shared/api/platform";
import { reduceActivityEvents, type ChatActivityItem } from "./activity";

/**
 * Old turns, rebuilt from what the server already stores.
 *
 * Two shapes exist and both end in the same reducer:
 * - a view that carries a persisted activity payload (read defensively; no
 *   contract field is assumed), and
 * - a turn that only knows its `task_id`. Its own append-only event log is the
 *   record of what happened, so the same `/agent/tasks/{id}/events` endpoint
 *   that the poll fallback reads rebuilds the timeline.
 *
 * A turn the backend stores as text only returns no rows, and the surface
 * renders its answer cleanly.
 */

interface EventsPage {
  events?: unknown;
  next_seq?: number;
  done?: boolean;
}

/** Pages a long turn may span before we stop asking; a finished turn needs one. */
const MAX_PAGES = 20;

const cache = new Map<string, ChatActivityItem[]>();
const inFlight = new Map<string, Promise<ChatActivityItem[]>>();

/** A persisted payload on a stored view, when one is present. */
export function activityFrom(payload: unknown): ChatActivityItem[] | undefined {
  if (!Array.isArray(payload)) return undefined;
  const items = reduceActivityEvents(payload);
  return items.length ? items : undefined;
}

async function readPages(taskId: string): Promise<ChatActivityItem[]> {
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
  return reduceActivityEvents(events);
}

/** The stored timeline of one task. Resolves `[]` when the log has no rows. */
export async function readStoredActivity(taskId: string): Promise<ChatActivityItem[]> {
  const cached = cache.get(taskId);
  if (cached) return cached;
  const pending = inFlight.get(taskId);
  if (pending) return pending;
  const request = readPages(taskId)
    // A failed read is not the same as an empty log: leave it uncached so a
    // later mount can try again.
    .then(items => {
      cache.set(taskId, items);
      return items;
    })
    .catch(() => [] as ChatActivityItem[])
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
 * The activity of a turn that was stored before this view mounted. The surface
 * renders the reply immediately; rows appear when the stored log arrives, and
 * nothing changes when it has none.
 */
export function useStoredActivity(taskId: string | null | undefined): ChatActivityItem[] | undefined {
  const [items, setItems] = useState<ChatActivityItem[] | undefined>(undefined);

  useEffect(() => {
    if (!taskId) return;
    let active = true;
    void readStoredActivity(taskId).then(
      next => {
        if (active && next.length) setItems(next);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [taskId]);

  return items;
}
