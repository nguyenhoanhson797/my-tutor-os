"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { platformFetch } from "@/shared/api/platform";
import { invalidateCachedReads } from "@/shared/api/reads";
import {
  isBuildTerminal,
  reduceCourseBuild,
  type BuildEventLike,
  type CourseBuildState,
} from "./buildEvents";
import { latestBuildPath } from "./latestBuild";

/** One page of a task's event log, as `GET /agent/tasks/{id}/events` returns it. */
interface EventsPage {
  events?: BuildEventLike[];
  next_seq?: number;
  done?: boolean;
}

interface TaskView {
  id: string;
  state?: string;
}

const POLL_MS = 2000;
/** A build's log is bounded by its plan; more pages than this means a broken cursor. */
const MAX_PAGES = 40;
/** The events endpoint's default page size; a full page may have another page behind it. */
const EVENT_PAGE_LIMIT = 200;

export interface CourseBuildController {
  state: CourseBuildState;
  /** The task the panel follows, or null when the course has no build. */
  taskId: string | null;
  /** The build's job state, derived from the event log once it reaches a terminal state. */
  jobState: string | null;
  loaded: boolean;
  unavailable: boolean;
  busy: boolean;
  cancel: () => Promise<void>;
  /** Starts a new build for the course. It plans only the lessons still empty: that is the retry. */
  retry: () => Promise<void>;
}

/**
 * Follows one course build: reads its event log from the cursor, polls until the build is
 * terminal, and exposes cancel and retry. The reduction is `reduceCourseBuild`; this hook only
 * moves events and requests.
 *
 * The event log is the single source of truth: its `done` flag and the folded build status carry
 * the terminal state, so each poll tick is one GET instead of a task view plus an event page.
 */
export function useCourseBuild(
  courseId: string | null,
  taskId: string | null,
  onTaskChange?: (taskId: string) => void,
): CourseBuildController {
  const [events, setEvents] = useState<BuildEventLike[]>([]);
  const [jobState, setJobState] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const cursor = useRef(0);
  const live = useRef(true);
  const followed = useRef<string | null>(null);
  const received = useRef<BuildEventLike[]>([]);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // A new task starts a fresh log; the cursor restarts with it.
  useEffect(() => {
    if (followed.current === taskId) return;
    followed.current = taskId;
    cursor.current = 0;
    received.current = [];
    setEvents([]);
    setLoaded(false);
    setUnavailable(false);
    setJobState(null);
  }, [taskId]);

  const readPages = useCallback(async (id: string): Promise<{ finished: boolean; batch: BuildEventLike[] }> => {
    const fetched: BuildEventLike[] = [];
    let finished = false;
    for (let page = 0; page < MAX_PAGES && live.current; page += 1) {
      const result = await platformFetch<EventsPage>(
        `/agent/tasks/${encodeURIComponent(id)}/events?after_seq=${cursor.current}`,
      );
      if (!live.current || followed.current !== id) {
        return { finished: false, batch: fetched };
      }
      const batch = Array.isArray(result?.events) ? result.events : [];
      if (batch.length) fetched.push(...batch);
      const next = typeof result?.next_seq === "number" ? result.next_seq : cursor.current;
      if (next > cursor.current) cursor.current = next;
      if (result?.done !== false) {
        finished = true;
        break;
      }
      // A short page is the end of the log for this tick. Only a full page
      // means another page may be waiting behind it, so a running build polls
      // once per tick instead of following every page with an empty read.
      if (batch.length < EVENT_PAGE_LIMIT) break;
    }
    return { finished, batch: fetched };
  }, []);

  useEffect(() => {
    if (!taskId) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function tick() {
      if (!live.current || !taskId) return;
      try {
        const { finished, batch } = await readPages(taskId);
        if (!live.current || followed.current !== taskId) return;
        if (batch.length) {
          received.current = [...received.current, ...batch];
          setEvents(previous => [...previous, ...batch]);
        }
        setLoaded(true);
        setUnavailable(false);
        const folded = reduceCourseBuild(received.current);
        if (finished || isBuildTerminal(folded.status)) {
          setJobState(
            folded.status === "done"
              ? "succeeded"
              : folded.status === "failed" || folded.status === "cancelled"
                ? folded.status
                : null,
          );
          return;
        }
      } catch {
        if (!live.current || followed.current !== taskId) return;
        setUnavailable(true);
      }
      if (!live.current || followed.current !== taskId) return;
      timer = setTimeout(tick, POLL_MS);
    }

    void tick();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [taskId, readPages]);

  const state = reduceCourseBuild(events);

  const cancel = useCallback(async () => {
    if (!taskId || busy) return;
    setBusy(true);
    try {
      await platformFetch(`/agent/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST" });
    } finally {
      if (live.current) setBusy(false);
    }
  }, [busy, taskId]);

  const retry = useCallback(async () => {
    if (!courseId || busy) return;
    setBusy(true);
    try {
      const task = await platformFetch<TaskView>(`/agent/courses/${encodeURIComponent(courseId)}/build`, {
        method: "POST",
        idempotencyKey: globalThis.crypto.randomUUID(),
      });
      if (live.current && task?.id) {
        // A retry is a new latest build: drop any cached lookup before following it.
        invalidateCachedReads(latestBuildPath(courseId));
        onTaskChange?.(task.id);
      }
    } finally {
      if (live.current) setBusy(false);
    }
  }, [busy, courseId, onTaskChange]);

  return {
    state,
    taskId,
    jobState,
    loaded,
    unavailable,
    busy,
    cancel,
    retry,
  };
}
