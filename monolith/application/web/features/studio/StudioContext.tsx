"use client";

import { createContext, useContext, useMemo } from "react";
import type { CourseDraftController } from "./draft/useCourseDraft";
import type { CourseContent } from "./draft/applyOps";
import { findBlock, findLesson, type OutlineLesson } from "./model";
import { draftBlocked } from "./draftStatus";

export interface StudioWorkspace {
  courseId: string;
  draft: CourseDraftController;
  lessonId: string | null;
  blockId: string | null;
  selectLesson: (lessonId: string | null) => void;
  selectBlock: (blockId: string | null) => void;
  /** Refetches the draft through the frozen T2.1 hook (remount boundary). */
  reload: () => void;
  /**
   * Pulls the committed course without remounting, so a writer that moved the
   * revision (a course build finishing a lesson) shows up without losing edits.
   */
  sync: () => Promise<void>;
  selectedLesson: OutlineLesson | null;
  selectedBlock: ReturnType<typeof findBlock>;
}

const StudioContext = createContext<StudioWorkspace | null>(null);

const refuse = () => undefined;

/**
 * While the controller is invalid, in conflict, or in a non-retryable error,
 * every editing surface goes through this guard: dispatch, undo and redo are
 * inert, so a stale form cannot queue more ops on top of a rejected batch.
 */
function guardDraft(draft: CourseDraftController): CourseDraftController {
  if (!draftBlocked(draft.status)) return draft;
  return { ...draft, dispatch: refuse, undo: refuse, redo: refuse, canUndo: false, canRedo: false };
}

export function StudioProvider({
  courseId,
  draft,
  lessonId,
  blockId,
  selectLesson,
  selectBlock,
  reload,
  sync,
  children,
}: {
  courseId: string;
  draft: CourseDraftController;
  lessonId: string | null;
  blockId: string | null;
  selectLesson: (lessonId: string | null) => void;
  selectBlock: (blockId: string | null) => void;
  reload: () => void;
  sync: () => Promise<void>;
  children: React.ReactNode;
}) {
  const value = useMemo<StudioWorkspace>(
    () => ({
      courseId,
      draft: guardDraft(draft),
      lessonId,
      blockId,
      selectLesson,
      selectBlock,
      reload,
      sync,
      selectedLesson: findLesson(draft.content, lessonId),
      selectedBlock: findBlock(draft.content, blockId),
    }),
    [blockId, courseId, draft, lessonId, reload, selectBlock, selectLesson, sync],
  );
  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

export function useStudio(): StudioWorkspace {
  const value = useContext(StudioContext);
  if (!value) throw new Error("useStudio must be used inside a StudioProvider");
  return value;
}

export function useStudioOptional(): StudioWorkspace | null {
  return useContext(StudioContext);
}

export function firstLessonId(content: CourseContent | null): string | null {
  return content?.modules[0]?.lessons[0]?.id ?? null;
}
