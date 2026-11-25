"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Folder, ListChecks } from "lucide-react";

import { cn } from "./styles";

export interface LessonOutlineLesson {
  id: string;
  title: string;
  /** A lesson whose learner-visible blocks are all quizzes. */
  assessment?: boolean;
}

export interface LessonOutlineModule {
  id: string;
  title: string;
  lessons: LessonOutlineLesson[];
}

export interface LessonOutlineProps {
  modules: LessonOutlineModule[];
  selectedLessonId?: string | null;
  /** Used when the outline is a picker rather than navigation. */
  onSelectLesson?: (lessonId: string) => void;
  /** When set, every lesson row becomes a link instead of a button. */
  hrefForLesson?: (lessonId: string) => string;
  /** Extra content under a lesson row (the learner map nests the open lesson's blocks). */
  detailForLesson?: (lessonId: string) => ReactNode;
  /** A panel may title itself, so the outline can drop its own heading. */
  showHeading?: boolean;
  className?: string;
}

/**
 * The read-only course outline: modules with their lessons, with the open
 * lesson marked `aria-current`. It is a navigation landmark, so it works as a
 * drawer body, a preview picker or the learner player's left panel.
 *
 * Lifted from the studio preview outline (`features/studio/outline`) so the
 * player and the preview do not import each other; the studio copy can switch
 * to this component when the two branches meet.
 */
export function LessonOutline({
  modules,
  selectedLessonId = null,
  onSelectLesson,
  hrefForLesson,
  detailForLesson,
  showHeading = true,
  className,
}: LessonOutlineProps) {
  const { t } = useTranslation();

  return (
    <nav aria-label={t("Course outline")} className={cn("min-w-0", className)}>
      {showHeading ? (
        <h2 className="mb-3 px-1 text-size-base font-strong text-foreground">
          {t("Course outline")}
        </h2>
      ) : null}
      <ol className="space-y-3">
        {modules.map(module => (
          <li key={module.id}>
            <p className="flex items-center gap-1.5 px-1 text-sm font-strong text-foreground">
              <Folder className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 truncate">{module.title}</span>
            </p>
            <ol className="ml-2 mt-1 space-y-0.5 border-l border-border pl-2">
              {module.lessons.map((lesson, index) => {
                const current = lesson.id === selectedLessonId;
                const body = (
                  <>
                    {lesson.assessment ? (
                      <span role="img" aria-label={t("Assessment")} className="text-teal">
                        <ListChecks className="h-4 w-4" aria-hidden="true" />
                      </span>
                    ) : (
                      <span
                        className="w-4 shrink-0 text-xs text-muted-foreground"
                        aria-hidden="true"
                      >
                        {index + 1}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate">{lesson.title}</span>
                  </>
                );
                const rowClass = cn(
                  "flex w-full items-center gap-2 rounded-control px-1 py-1.5 text-left text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  // A phone row is a real 40px touch target; the column keeps
                  // the tighter outline rhythm from lg.
                  "min-h-10 lg:min-h-0",
                  current
                    ? "bg-accent font-label text-brand-soft-foreground"
                    : "text-foreground hover:bg-surface-subtle",
                );
                return (
                  <li key={lesson.id}>
                    {hrefForLesson ? (
                      <Link
                        href={hrefForLesson(lesson.id)}
                        aria-current={current ? "page" : undefined}
                        className={rowClass}
                      >
                        {body}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        aria-current={current ? "page" : undefined}
                        onClick={() => onSelectLesson?.(lesson.id)}
                        className={rowClass}
                      >
                        {body}
                      </button>
                    )}
                    {detailForLesson?.(lesson.id)}
                  </li>
                );
              })}
            </ol>
          </li>
        ))}
      </ol>
    </nav>
  );
}
