"use client";

import { useTranslation } from "react-i18next";

import { cn } from "./styles";

export interface LessonOrdinalChipProps {
  /** The lesson's one-based position in the course. */
  number: number;
  /** How many lessons the course has. Zero or less falls back to "Lesson N". */
  total: number;
  className?: string;
}

/**
 * "Lesson 2 of 5": where this lesson sits in the course.
 *
 * The studio puts the same pill on the lesson hero, and the landing page shows
 * the same sentence beside its Continue button, so a learner meets one ordinal
 * everywhere. It is a soft brand pill rather than a status colour: the position
 * is orientation, not a state, and it must not be read as done, current or
 * upcoming.
 *
 * The text is the accessible name, so nothing here is hidden from a screen
 * reader and no colour alone carries the meaning.
 */
export function LessonOrdinalChip({ number, total, className }: LessonOrdinalChipProps) {
  const { t } = useTranslation();
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full bg-accent px-2.5 py-1 text-xs font-strong text-brand-soft-foreground",
        className,
      )}
    >
      {total > 0
        ? t("Lesson {{number}} of {{total}}", { number, total })
        : t("Lesson {{number}}", { number })}
    </span>
  );
}
