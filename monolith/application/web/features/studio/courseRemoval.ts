import type { CourseRemovalResult } from "./api";

/** Titles longer than this are confirmed by typing the DELETE word instead of the title. */
export const LONG_TITLE_LIMIT = 40;

/** What the owner must type: the course title, or the localized DELETE word for long or blank titles. */
export function confirmationPhrase(title: string, deleteWord: string): string {
  const trimmed = title.trim();
  if (!trimmed || trimmed.length > LONG_TITLE_LIMIT) return deleteWord;
  return trimmed;
}

/** Case-insensitive, whitespace-trimmed match. An empty phrase never matches. */
export function phraseMatches(typed: string, phrase: string): boolean {
  return phrase.length > 0 && typed.trim().toLocaleLowerCase() === phrase.toLocaleLowerCase();
}

/**
 * How a removal ended, as the page needs it. `gone` means the server no longer knows the course
 * (already removed, or not visible to this user), so the list should simply refresh.
 */
export type RemovalOutcome =
  | { kind: "removed"; courseId: string; result: CourseRemovalResult }
  | { kind: "gone"; courseId: string };
