import type { TFunction } from "i18next";

import type { TutorLead } from "../memory/types";

export type StepId = "background" | "goal" | "pace" | "style" | "content_style" | "lead";
export type StepKind = "text" | "pace" | "choices" | "content_style" | "level";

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
  { id: "content_style", kind: "content_style" },
  { id: "lead", kind: "level" },
];

/** The longest free-text answer. The field blocks anything longer. */
export const MAX_ANSWER = 300;

export const PACE_MINUTES = [15, 30, 45, 60, 90] as const;

export const STYLE_CHOICES = ["reading", "examples", "practice_first"] as const;
export type StyleChoice = (typeof STYLE_CHOICES)[number];

/** The learning-profile preference keys the content style answer is saved under. */
export const CONTENT_STYLE_KEY = "content_style";
export const CONTENT_STYLE_NOTE_KEY = "content_style_note";

export const CONTENT_STYLES = ["text_first", "more_visuals", "video_images", "balanced"] as const;
export type ContentStyle = (typeof CONTENT_STYLES)[number];

/** What a learner who skipped the question is treated as preferring. */
export const DEFAULT_CONTENT_STYLE: ContentStyle = "balanced";

/** The saved style, or the default when nothing valid is saved. */
export function contentStyleOf(preferences: Record<string, string> | null | undefined): ContentStyle {
  const saved = preferences?.[CONTENT_STYLE_KEY];
  return CONTENT_STYLES.includes(saved as ContentStyle)
    ? (saved as ContentStyle)
    : DEFAULT_CONTENT_STYLE;
}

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
    case "content_style":
      return t("Which content style do you prefer?");
    case "lead":
      return t("How much should your tutor lead?");
  }
}

/** The option's name on its card. */
export function contentStyleLabel(choice: ContentStyle, t: TFunction): string {
  switch (choice) {
    case "text_first":
      return t("Text-first");
    case "more_visuals":
      return t("More visuals");
    case "video_images":
      return t("Video + images preferred");
    case "balanced":
      return t("Balanced");
  }
}

/** One line under the option's name, saying what it means. */
export function contentStyleHint(choice: ContentStyle, t: TFunction): string {
  switch (choice) {
    case "text_first":
      return t("Reading and written explanations.");
    case "more_visuals":
      return t("Diagrams, images and visual examples.");
    case "video_images":
      return t("Short videos and pictures wherever possible.");
    case "balanced":
      return t("A mix of text, visuals and practice.");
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
