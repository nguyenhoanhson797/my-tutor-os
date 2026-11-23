"use client";

import { useTranslation } from "react-i18next";
import type { CourseLevel } from "../draft/applyOps";
import type { OutlineLesson } from "../model";
import { LessonHeroArt } from "./LessonHeroArt";

const LEVEL_LABELS: Record<CourseLevel, string> = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
};

export interface LessonHeroProps {
  lesson: OutlineLesson;
  /** Course description, used when the lesson has no objectives of its own. */
  courseDescription?: string;
  /** Total lessons in the course, for the "Lesson 1 of 3" badge. */
  lessonTotal?: number;
}

/**
 * The lesson header inside the document: a purple card with the lesson pill,
 * title, the first objective (or the course description) as the intro, and a
 * meta row of what the author set: time, difficulty and objective count. The
 * block count stays in the canvas footer.
 */
export function LessonHero({ lesson, courseDescription, lessonTotal = 0 }: LessonHeroProps) {
  const { t } = useTranslation();
  const description =
    lesson.lesson.objectives?.[0] ?? (courseDescription?.trim() || null);
  const number = lesson.index + 1;
  const minutes = lesson.lesson.estimated_minutes ?? 0;
  const difficulty = lesson.lesson.difficulty;
  const objectiveCount = lesson.lesson.objectives?.length ?? 0;
  const meta = [
    minutes > 0 ? t("{{minutes}} min", { minutes }) : null,
    difficulty ? t(LEVEL_LABELS[difficulty]) : null,
    objectiveCount > 0
      ? t(objectiveCount === 1 ? "{{count}} objective" : "{{count}} objectives", {
          count: objectiveCount,
        })
      : null,
  ].filter((item): item is string => item !== null);

  return (
    <header className="relative overflow-hidden rounded-panel bg-gradient-brand p-card-lg text-brand-foreground shadow-raised sm:p-8">
      <div className="relative z-10 sm:max-w-[60%]">
        <span className="inline-flex items-center rounded-full bg-primary-foreground/20 px-2.5 py-1 text-xs font-strong">
          {lessonTotal > 0
            ? t("Lesson {{number}} of {{total}}", { number, total: lessonTotal })
            : t("Lesson {{number}}", { number })}
        </span>
        <h1 className="mt-3 text-3xl font-heading tracking-tight">
          {lesson.lesson.title}
        </h1>
        {description ? (
          <p className="mt-2 max-w-[65ch] text-base leading-6 text-brand-foreground/90">
            {description}
          </p>
        ) : null}
        {meta.length > 0 ? (
          <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs font-label text-brand-foreground/90">
            {meta.map(item => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
      </div>
      <LessonHeroArt />
    </header>
  );
}
