import type { TFunction } from "i18next";

import type { TutorLead } from "../memory/types";

export type StepId = "background" | "goal" | "pace" | "style" | "lead";
export type StepKind = "text" | "pace" | "choices" | "level";

export interface Step {
  id: StepId;
  kind: StepKind;
}

/** The questions, in the order the spec gives them. */
export const STEPS: readonly Step[] = [
  { id: "background", kind: "text" },
  { id: "goal", kind: "text" },
  { id: "pace", kind: "pace" },
  { id: "style", kind: "choices" },
  { id: "lead", kind: "level" },
];

/** The longest free-text answer. The field blocks anything longer. */
export const MAX_ANSWER = 300;

export const PACE_MINUTES = [15, 30, 45, 60, 90] as const;

export const STYLE_CHOICES = ["reading", "examples", "practice_first"] as const;
export type StyleChoice = (typeof STYLE_CHOICES)[number];

/**
 * With personalization off only the two settings are asked. Pace and the tutor lead level are
 * planner settings, so they work either way; background, goals and style would be memory.
 */
export function stepsFor(personalization: boolean): readonly Step[] {
  return personalization
    ? STEPS
    : STEPS.filter(step => step.id === "pace" || step.id === "lead");
}

export function questionFor(step: StepId, t: TFunction): string {
  switch (step) {
    case "background":
      return t("What's your background? For example, “I write TypeScript every day.”");
    case "goal":
      return t("What do you want to learn, and why?");
    case "pace":
      return t("How much time can you give each day, and on which days?");
    case "style":
      return t("How do you like to learn?");
    case "lead":
      return t("How much should your tutor lead?");
  }
}

/** A short label for a chip. */
export function styleChipLabel(choice: StyleChoice, t: TFunction): string {
  switch (choice) {
    case "reading":
      return t("Reading");
    case "examples":
      return t("Examples");
    case "practice_first":
      return t("Practice first");
  }
}

/** The same choice as it reads inside a sentence. */
export function styleSentenceLabel(choice: StyleChoice, t: TFunction): string {
  switch (choice) {
    case "reading":
      return t("reading");
    case "examples":
      return t("examples");
    case "practice_first":
      return t("practice first");
  }
}

export function leadLabel(level: TutorLead, t: TFunction): string {
  switch (level) {
    case "lead_every_section":
      return t("Lead me through every section");
    case "kick_off_each_lesson":
      return t("Kick off each lesson, then let me drive");
    case "only_when_asked":
      return t("Only when I ask");
  }
}
