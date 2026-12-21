"use client";

import type { ReactNode } from "react";

import { cn } from "./styles";

import type { OutlineLessonState } from "./OutlineRow";

/**
 * The module/lesson skeleton of a course outline.
 *
 * Modules stack, each with its heading row and an inset lesson list. The two
 * row renderers are the callers' (that is where a link, a drag handle or an
 * inline rename lives), so the builder and the learner share the skeleton and
 * the row anatomy without sharing their editing model.
 */

export interface OutlineListLesson {
  id: string;
  title: string;
  /** A lesson whose learner-visible blocks are all quizzes. */
  assessment?: boolean;
  /** The learner's state for this lesson, when the caller knows it. */
  state?: OutlineLessonState;
}

export interface OutlineListModule<TLesson extends OutlineListLesson = OutlineListLesson> {
  id: string;
  title: string;
  lessons: TLesson[];
}

export interface OutlineListLessonContext<TModule extends OutlineListModule> {
  module: TModule;
  index: number;
  current: boolean;
}

export interface OutlineListProps<
  TLesson extends OutlineListLesson = OutlineListLesson,
  TModule extends OutlineListModule<TLesson> = OutlineListModule<TLesson>,
> {
  modules: TModule[];
  selectedLessonId?: string | null;
  /** A module's heading row. `open` is false only when `isModuleOpen` says so. */
  renderModule: (module: TModule, context: { open: boolean }) => ReactNode;
  /** A lesson row. `current` is true for `selectedLessonId`. */
  renderLesson: (lesson: TLesson, context: OutlineListLessonContext<TModule>) => ReactNode;
  /** Extra content under a lesson row (the learner map nests the open lesson's blocks). */
  detailForLesson?: (lessonId: string) => ReactNode;
  /**
   * A row at the bottom of a module's lesson list (the authoring outline's
   * add-lesson row). Rendered only while the module is open.
   */
  renderModuleFooter?: (module: TModule) => ReactNode;
  /** Content after the last module (the authoring outline's add-module row). */
  footer?: ReactNode;
  /** The authoring outline collapses a module; the read outlines never do. */
  isModuleOpen?: (module: TModule) => boolean;
  /**
   * How far the lesson list sits inside the module. `wide` clears a collapse
   * toggle and a drag handle; `tight` clears just the module marker.
   */
  inset?: "tight" | "wide";
  /** Rendered inside the landmark, above the modules (the outline's heading). */
  heading?: ReactNode;
  ariaLabel: string;
  className?: string;
}

export function OutlineList<TLesson extends OutlineListLesson, TModule extends OutlineListModule<TLesson>>({
  modules,
  selectedLessonId = null,
  renderModule,
  renderLesson,
  detailForLesson,
  renderModuleFooter,
  footer,
  isModuleOpen,
  inset = "tight",
  heading,
  ariaLabel,
  className,
}: OutlineListProps<TLesson, TModule>) {
  return (
    <nav aria-label={ariaLabel} className={cn("min-w-0", className)}>
      {heading}
      <ol className="space-y-3">
        {modules.map(module => {
          const open = isModuleOpen ? isModuleOpen(module) : true;
          return (
            <li key={module.id}>
              {renderModule(module, { open })}
              {open ? (
                <ol
                  className={cn(
                    "mt-1 space-y-0.5 border-l border-border pl-2",
                    inset === "wide" ? "ml-6" : "ml-2",
                  )}
                >
                  {module.lessons.map((lesson, index) => (
                    <li key={lesson.id}>
                      {renderLesson(lesson, {
                        module,
                        index,
                        current: lesson.id === selectedLessonId,
                      })}
                      {detailForLesson?.(lesson.id)}
                    </li>
                  ))}
                  {renderModuleFooter ? <li>{renderModuleFooter(module)}</li> : null}
                </ol>
              ) : null}
            </li>
          );
        })}
      </ol>
      {footer}
    </nav>
  );
}
