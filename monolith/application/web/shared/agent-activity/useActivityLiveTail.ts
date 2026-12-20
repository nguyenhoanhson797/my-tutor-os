"use client";

/**
 * The drawer's live tail, kept out of `AgentActivityDrawer` so it stays inside
 * the file-size budget: subscribes to the freshest task the session points at
 * and queues every event for the drawer to append.
 */

import { useEffect, type Dispatch, type RefObject, type SetStateAction } from "react";

import type { ActivityEvent, ActivitySession, AgentActivityAdapter } from "./adapter";

export interface ActivityLiveTailOptions {
  adapter: AgentActivityAdapter;
  session: ActivitySession | null;
  /** The loaded page: its newest task id and each task's last seq. */
  events: ActivityEvent[] | null;
  paused: boolean;
  /** Events received but not yet drawn (paused or waiting for the next render). */
  queue: RefObject<ActivityEvent[]>;
  setNewCount: Dispatch<SetStateAction<number>>;
  /**
   * A value that changes when a new row arrived (`loadedCount` in the drawer):
   * the effect rebuilds through it so `after` moves with the tail.
   */
  rebuildKey: number;
}

export function useActivityLiveTail({
  adapter,
  session,
  events,
  paused,
  queue,
  setNewCount,
  rebuildKey,
}: ActivityLiveTailOptions): void {
  useEffect(() => {
    if (!session || paused) return;
    let newestLoadedTaskId: string | undefined;
    for (let index = (events?.length ?? 0) - 1; index >= 0 && !newestLoadedTaskId; index -= 1) {
      newestLoadedTaskId = events?.[index]?.taskId;
    }
    const taskId = session.liveTailTaskId ?? session.taskId ?? newestLoadedTaskId;
    if (!taskId) return;
    const lastSeq = (events ?? []).reduce(
      (max, event) => (event.taskId === taskId ? Math.max(max, event.seq) : max),
      0,
    );
    return adapter.subscribe({ sessionId: session.id, taskId, after: { seq: lastSeq } }, event => {
      queue.current.push(event);
      setNewCount(count => count + 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `rebuildKey` is the rebuild signal, not the whole array
  }, [adapter, rebuildKey, paused, session]);
}
