"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { platformFetch } from "@/shared/api/platform";
import {
  isBuildTerminal,
  reduceCourseBuild,
  type BuildEventLike,
  type CourseBuildState,
} from "./buildEvents";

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

export interface CourseBuildController {
  state: CourseBuildState;
  /** The task the panel follows, or null when the course has no build. */
  taskId: string | null;
  /** The build's job state from the task view, when known (queued, running, succeeded, ...). */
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
    setEvents([]);
    setLoaded(false);
    setUnavailable(false);
    setJobState(null);
  }, [taskId]);

  const readPages = useCallback(async (id: string): Promise<boolean> => {
    let finished = false;
    for (let page = 0; page < MAX_PAGES && live.current; page += 1) {
      const result = await platformFetch<EventsPage>(
        `/agent/tasks/${encodeURIComponent(id)}/events?after_seq=${cursor.current}`,
      );
      const batch = Array.isArray(result?.events) ? result.events : [];
      if (batch.length) setEvents(previous => [...previous, ...batch]);
      const next = typeof result?.next_seq === "number" ? result.next_seq : cursor.current;
      if (next > cursor.current) cursor.current = next;
      if (result?.done !== false) {
        finished = true;
        break;
      }
      if (!batch.length) break;
    }
    return finished;
  }, []);

  useEffect(() => {
    if (!taskId) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function tick() {
      if (!live.current || !taskId) return;
      try {
        const [task] = await Promise.all([
          platformFetch<TaskView>(`/agent/tasks/${encodeURIComponent(taskId)}`).catch(() => null),
          readPages(taskId),
        ]);
        if (!live.current) return;
        setLoaded(true);
        setUnavailable(false);
        if (task?.state) setJobState(task.state);
        const terminal = task?.state === "succeeded" || task?.state === "failed" || task?.state === "cancelled";
        if (terminal) return;
      } catch {
        if (!live.current) return;
        setUnavailable(true);
      }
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
      if (live.current && task?.id) onTaskChange?.(task.id);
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
