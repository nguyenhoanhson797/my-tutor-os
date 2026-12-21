"use client";

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { OutlineList } from "./OutlineList";
import { OutlineLessonStateChip, OutlineMarker, OutlineModuleMarker, OutlineRow } from "./OutlineRow";
import type { OutlineLessonState } from "./OutlineRow";

export interface LessonOutlineLesson {
  id: string;
  title: string;
  /** A lesson whose learner-visible blocks are all quizzes. */
  assessment?: boolean;
  /** The learner's state for this lesson, when the caller knows it. */
  state?: OutlineLessonState;
}

export interface LessonOutlineModule {
  id: string;
  title: string;
  lessons: LessonOutlineLesson[];
}

/** What a row link does when the learner hovers or focuses it, so the caller can warm it. */
export interface LessonOutlineLinkHandlers {
  onMouseEnter: () => void;
  onFocus: () => void;
}

export interface LessonOutlineProps {
  modules: LessonOutlineModule[];
  selectedLessonId?: string | null;
  /** Used when the outline is a picker rather than navigation. */
  onSelectLesson?: (lessonId: string) => void;
  /** When set, every lesson row becomes a link instead of a button. */
  hrefForLesson?: (lessonId: string) => string;
  /** Hover and focus handlers for a lesson's row link (a prefetch); optional. */
  linkHandlersForLesson?: (lessonId: string) => LessonOutlineLinkHandlers | undefined;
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
 * The rows are `OutlineRow` (the same anatomy the builder's edit outline
 * uses); the module/lesson nesting is `OutlineList`.
 */
export function LessonOutline({
  modules,
  selectedLessonId = null,
  onSelectLesson,
  hrefForLesson,
  linkHandlersForLesson,
  detailForLesson,
  showHeading = true,
  className,
}: LessonOutlineProps) {
  const { t } = useTranslation();
  const heading = t("Course outline");

  return (
    <OutlineList
      modules={modules}
      selectedLessonId={selectedLessonId}
      ariaLabel={heading}
      className={className}
      detailForLesson={detailForLesson}
      heading={
        showHeading ? (
          <h2 className="mb-3 px-1 text-size-base font-strong text-foreground">{heading}</h2>
        ) : undefined
      }
      renderModule={module => (
        <OutlineRow density="module" marker={<OutlineModuleMarker />}>
          <span className="block truncate font-strong">{module.title}</span>
        </OutlineRow>
      )}
      renderLesson={(lesson, { index, current }) => (
        <OutlineRow
          href={hrefForLesson?.(lesson.id)}
          onClick={onSelectLesson ? () => onSelectLesson(lesson.id) : undefined}
          onMouseEnter={
            hrefForLesson ? linkHandlersForLesson?.(lesson.id)?.onMouseEnter : undefined
          }
          onFocus={hrefForLesson ? linkHandlersForLesson?.(lesson.id)?.onFocus : undefined}
          current={current}
          ariaCurrent={current ? (hrefForLesson ? "page" : "true") : undefined}
          marker={
            <OutlineMarker
              assessment={lesson.assessment}
              index={index}
              assessmentLabel={t("Assessment")}
            />
          }
          status={lesson.state ? <OutlineLessonStateChip state={lesson.state} /> : undefined}
        >
          <span className="block truncate">{lesson.title}</span>
        </OutlineRow>
      )}
    />
  );
}
