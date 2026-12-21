import type { TFunction } from "i18next";

import { formatList } from "../lists";
import type { MemoryCategory, TutorLead } from "../memory/types";
import {
  contentStyleLabel,
  leadLabel,
  styleChipLabel,
  styleSentenceLabel,
  type ContentStyle,
  type StepId,
  type StyleChoice,
} from "./steps";

export type StepAnswer =
  | { step: "background" | "goal"; text: string }
  | { step: "pace"; minutes: number; weekdays: number[] }
  | { step: "style"; choices: StyleChoice[] }
  | { step: "content_style"; style: ContentStyle; note: string }
  | { step: "lead"; level: TutorLead };

export interface FactDraft {
  category: MemoryCategory;
  text: string;
}

/** 2024-01-01 is a Monday, so day 0 is Monday, matching the planner's weekdays. */
export function weekdayName(day: number, locale: string, width: "short" | "long" = "short"): string {
  return new Intl.DateTimeFormat(locale, { weekday: width, timeZone: "UTC" }).format(
    new Date(Date.UTC(2024, 0, 1 + day)),
  );
}

function daysOf(weekdays: number[], locale: string): string {
  const ordered = [...new Set(weekdays)].sort((a, b) => a - b);
  return formatList(ordered.map(day => weekdayName(day, locale)), locale);
}

export function paceSentence(
  minutes: number,
  weekdays: number[],
  t: TFunction,
  locale = "en",
): string {
  return new Set(weekdays).size === 7
    ? t("I study {{minutes}} minutes every day.", { minutes })
    : t("I study {{minutes}} minutes a day on {{days}}.", {
        minutes,
        days: daysOf(weekdays, locale),
      });
}

/**
 * The memory fact a step's answer becomes, or null when it becomes none: a skipped or empty
 * answer, and the tutor lead level, which is a setting and not something the learner said.
 */
export function factFor(
  step: StepId,
  answer: StepAnswer | null | undefined,
  t: TFunction,
  locale = "en",
): FactDraft | null {
  if (!answer || answer.step !== step) return null;
  switch (answer.step) {
    case "background": {
      const text = answer.text.trim();
      return text ? { category: "profile", text } : null;
    }
    case "goal": {
      const text = answer.text.trim();
      return text ? { category: "scope", text } : null;
    }
    case "pace":
      return answer.weekdays.length > 0 && answer.minutes > 0
        ? { category: "preferences", text: paceSentence(answer.minutes, answer.weekdays, t, locale) }
        : null;
    case "style": {
      if (!answer.choices.length) return null;
      const styles = formatList(
        answer.choices.map(choice => styleSentenceLabel(choice, t)),
        locale,
      );
      return { category: "preferences", text: t("I learn best with {{styles}}.", { styles }) };
    }
    case "content_style":
      // A learning-profile preference, saved through the settings API, not a memory fact.
      return null;
    case "lead":
      return null;
  }
}

/** The answer as the learner's own chat bubble. */
export function answerText(answer: StepAnswer, t: TFunction, locale = "en"): string {
  switch (answer.step) {
    case "background":
    case "goal":
      return answer.text.trim();
    case "pace":
      return new Set(answer.weekdays).size === 7
        ? t("{{minutes}} minutes a day, every day", { minutes: answer.minutes })
        : t("{{minutes}} minutes a day, {{days}}", {
            minutes: answer.minutes,
            days: daysOf(answer.weekdays, locale),
          });
    case "style":
      return formatList(
        answer.choices.map(choice => styleChipLabel(choice, t)),
        locale,
      );
    case "content_style": {
      const label = contentStyleLabel(answer.style, t);
      return answer.note ? t("{{style}} - {{note}}", { style: label, note: answer.note }) : label;
    }
    case "lead":
      return leadLabel(answer.level, t);
  }
}
