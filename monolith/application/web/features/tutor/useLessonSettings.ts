"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { TUTOR_LEADS } from "@/features/learner-home/memory/types";
import type { LessonSettingsView, LessonViewMode } from "@/features/learner-home/types";
import { platformFetch } from "@/shared/api/platform";

import type { LeadLevel } from "./thread";

export const DEFAULT_VIEW: LessonViewMode = "tutor";
export const DEFAULT_LEAD: LeadLevel = "kick_off_each_lesson";

export interface LessonSettings {
  view: LessonViewMode;
  lead: LeadLevel;
}

export interface LessonSettingsModel extends LessonSettings {
  status: "loading" | "ready" | "error";
  /** True after a save was refused or failed; the previous values are back. Cleared by the next save. */
  saveFailed: boolean;
  save: (patch: Partial<LessonSettings>) => Promise<void>;
}

/** A missing or malformed field reads as its default, so a bad payload never blocks the lesson. */
function normalize(value: unknown, defaultView: LessonViewMode): LessonSettings {
  const raw = (value ?? {}) as Partial<LessonSettingsView>;
  return {
    view: raw.view === "lesson" || raw.view === "tutor" ? raw.view : defaultView,
    lead: TUTOR_LEADS.includes(raw.lead as LeadLevel) ? (raw.lead as LeadLevel) : DEFAULT_LEAD,
  };
}

/**
 * The learner's lesson settings: which face a lesson opens in, and how much the tutor leads.
 * A failed read leaves the defaults, so the lesson opens in the Guided face.
 * A save shows at once and goes back when the server refuses it. `defaultView` only fills
 * a missing choice — an explicit saved view always wins.
 *
 * The read goes through the lesson bootstrap (item 472 slice 2): the aggregate carries
 * `lesson_settings`, so the page's one read answers this too; the standalone
 * `GET /lesson-settings` is the fallback for a server without the aggregate.
 */
export function useLessonSettings(
  defaultView: LessonViewMode = DEFAULT_VIEW,
  scope?: { enrollmentId?: string; lessonId?: string },
): LessonSettingsModel {
  const enrollmentId = scope?.enrollmentId;
  const lessonId = scope?.lessonId;
  const [state, setState] = useState<{
    status: "loading" | "ready" | "error";
    saveFailed: boolean;
    settings: LessonSettings;
  }>({
    status: "loading",
    saveFailed: false,
    settings: { view: defaultView, lead: DEFAULT_LEAD },
  });
  const settingsRef = useRef(state.settings);
  const latestSave = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      // Loaded lazily: the settings read is a small hook, and the bootstrap client
      // (and its read-cache module) is only needed once a lesson page mounts.
      const { readLessonBootstrap } = await import("@/features/learner-home/lessonBootstrap");
      return readLessonBootstrap<unknown>({
        enrollmentId,
        lessonId,
        section: "settings",
        read: () => platformFetch<unknown>("/lesson-settings"),
        pick: bootstrap => bootstrap.lesson_settings,
      });
    })().then(
      value => {
        if (!active) return;
        settingsRef.current = normalize(value, defaultView);
        setState(current => ({ ...current, status: "ready", settings: settingsRef.current }));
      },
      () => {
        if (active) setState(current => ({ ...current, status: "error" }));
      },
    );
    return () => {
      active = false;
    };
  }, [defaultView, enrollmentId, lessonId]);

  const save = useCallback(async (patch: Partial<LessonSettings>) => {
    const previous = settingsRef.current;
    const optimistic = { ...previous, ...patch };
    const saveId = (latestSave.current += 1);
    settingsRef.current = optimistic;
    setState(current => ({ ...current, saveFailed: false, settings: optimistic }));
    try {
      const saved = normalize(
        await platformFetch<unknown>("/lesson-settings", { method: "PUT", body: patch }),
        defaultView,
      );
      if (!mounted.current || saveId !== latestSave.current) return;
      settingsRef.current = saved;
      setState(current => ({ ...current, status: "ready", settings: saved }));
    } catch {
      if (!mounted.current || saveId !== latestSave.current) return;
      settingsRef.current = previous;
      setState(current => ({ ...current, saveFailed: true, settings: previous }));
    }
  }, [defaultView]);

  return {
    status: state.status,
    saveFailed: state.saveFailed,
    view: state.settings.view,
    lead: state.settings.lead,
    save,
  };
}
