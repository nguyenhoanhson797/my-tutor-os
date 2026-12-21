import { platformFetch } from "@/shared/api/platform";

import { invalidateLearnerCache } from "../api";
import { readLearningProfile } from "../memory/api";
import type { LearningProfileView } from "../types";
import { CONTENT_STYLE_KEY, CONTENT_STYLE_NOTE_KEY, type ContentStyle } from "./steps";

/**
 * Saves the content style next to the other learning-profile preferences.
 * The read comes first: the PUT replaces the whole preference map, and its
 * revision guards the write. An empty note clears an earlier one.
 */
export async function saveContentStyle(
  style: ContentStyle,
  note = "",
): Promise<LearningProfileView> {
  const profile = await readLearningProfile();
  const preferences: Record<string, string> = {
    ...profile.preferences,
    [CONTENT_STYLE_KEY]: style,
  };
  const trimmed = note.trim();
  if (trimmed) preferences[CONTENT_STYLE_NOTE_KEY] = trimmed;
  else delete preferences[CONTENT_STYLE_NOTE_KEY];
  const saved = await platformFetch<LearningProfileView>("/learning-profile", {
    method: "PUT",
    revision: profile.revision,
    body: { availability: profile.availability, preferences },
  });
  invalidateLearnerCache("/learning-profile");
  return saved;
}
