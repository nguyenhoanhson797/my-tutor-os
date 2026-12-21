"use client";

import { useCallback, useEffect, useRef } from "react";

import { prefetchLessonBootstrap } from "@/features/learner-home/lessonBootstrap";

/** How long a hover must hold before the lesson starts loading. */
export const HOVER_DEBOUNCE_MS = 120;

export interface LessonPrefetchHandlers {
  onMouseEnter: () => void;
  onFocus: () => void;
}

/**
 * True on a device with no hover (a touch screen), where hovering is not a thing and a
 * prefetch on first contact would spend a read the learner may never open.
 */
export function hoverPrefetchAllowed(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(hover: hover)").matches && window.matchMedia("(pointer: fine)").matches;
}

/**
 * Warm a lesson's bootstrap when the learner hovers or focuses the link that opens it
 * (item 472 slice 2). One hook per surface; `handlersFor(lessonId)` gives each row its own
 * stable handlers.
 *
 * - Hover waits `HOVER_DEBOUNCE_MS`, so sliding the pointer across an outline costs nothing.
 * - Keyboard focus warms at once: focusing a row is already a decision.
 * - A lesson is warmed once: repeated hover, or hover after focus, never issues a second
 *   read, and the bootstrap client's page-load reuse means a click lands on the same read.
 * - Nothing is prefetched on a touch device, or for the lesson already open.
 */
export function useLessonPrefetch(
  enrollmentId: string,
  currentLessonId?: string,
): { handlersFor: (lessonId: string) => LessonPrefetchHandlers } {
  const allowed = useRef(false);
  const warmed = useRef(new Set<string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    allowed.current = hoverPrefetchAllowed();
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const start = useCallback(
    (lessonId: string, delay: number) => {
      if (!allowed.current || !enrollmentId || !lessonId) return;
      if (currentLessonId && lessonId === currentLessonId) return;
      if (warmed.current.has(lessonId) || timers.current.has(lessonId)) return;
      warmed.current.add(lessonId);
      timers.current.set(
        lessonId,
        setTimeout(() => {
          timers.current.delete(lessonId);
          void prefetchLessonBootstrap(enrollmentId, lessonId);
        }, delay),
      );
    },
    [enrollmentId, currentLessonId],
  );

  const handlersFor = useCallback(
    (lessonId: string): LessonPrefetchHandlers => ({
      onMouseEnter: () => start(lessonId, HOVER_DEBOUNCE_MS),
      onFocus: () => start(lessonId, 0),
    }),
    [start],
  );

  return { handlersFor };
}
