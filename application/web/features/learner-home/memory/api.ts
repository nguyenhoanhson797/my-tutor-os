import { platformFetch } from "@/features/platform/api";
import type { PageResult } from "@/features/platform/contracts";

import { invalidateLearnerCache } from "../api";
import type { LearningProfileView } from "../types";
import type {
  MemoryCategory,
  MemoryFactView,
  MemoryNoteView,
  OnboardingInput,
  OnboardingView,
  TutorLead,
} from "./types";

const PAGE_SIZE = 100;
// 500 facts is far more than a person keeps; the cap stops a runaway cursor.
const MAX_PAGES = 5;

/** Every fact the learner has, following the cursor. */
export async function fetchMemory(): Promise<MemoryFactView[]> {
  const items: MemoryFactView[] = [];
  let cursor: string | null = null;
  for (let pageNumber = 0; pageNumber < MAX_PAGES; pageNumber += 1) {
    const query: string = `limit=${PAGE_SIZE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const result: PageResult<MemoryFactView> = await platformFetch<PageResult<MemoryFactView>>(
      `/memory?${query}`,
    );
    items.push(...result.items);
    cursor = result.next_cursor ?? null;
    if (!cursor) break;
  }
  return items;
}

export async function fetchMemoryNotes(): Promise<MemoryNoteView[]> {
  const result = await platformFetch<{ items: MemoryNoteView[] }>("/memory/notes");
  return result.items;
}

export const fetchMemoryPreferences = () =>
  platformFetch<{ personalization: boolean }>("/memory/preferences");

export const setPersonalization = (personalization: boolean) =>
  platformFetch<{ personalization: boolean }>("/memory/preferences", {
    method: "PUT",
    body: { personalization },
  });

/** An explicit add by the learner: they typed it, so it is confirmed. */
export const createFact = (input: { category: MemoryCategory; text: string }) =>
  platformFetch<MemoryFactView>("/memory", {
    method: "POST",
    body: { ...input, user_confirmed: true },
  });

export const correctFact = (
  fact: Pick<MemoryFactView, "id" | "revision" | "category">,
  text: string,
) =>
  platformFetch<MemoryFactView>(`/memory/${encodeURIComponent(fact.id)}`, {
    method: "PATCH",
    revision: fact.revision,
    body: { category: fact.category, text, user_confirmed: true },
  });

export const deleteFact = (id: string) =>
  platformFetch<void>(`/memory/${encodeURIComponent(id)}`, { method: "DELETE" });

export const correctNote = (note: Pick<MemoryNoteView, "id" | "revision">, text: string) =>
  platformFetch<MemoryNoteView>(`/memory/notes/${encodeURIComponent(note.id)}`, {
    method: "PATCH",
    revision: note.revision,
    body: { text },
  });

export const deleteNote = (id: string) =>
  platformFetch<void>(`/memory/notes/${encodeURIComponent(id)}`, { method: "DELETE" });

export const deleteAllMemory = () =>
  platformFetch<{ facts: number; notes: number }>("/memory", { method: "DELETE" });

export const exportMemory = () => platformFetch<unknown>("/memory/export");

export const fetchOnboarding = () => platformFetch<OnboardingView>("/onboarding");

export const saveOnboarding = (input: OnboardingInput) =>
  platformFetch<OnboardingView>("/onboarding", { method: "PUT", body: input });

/** The profile is read fresh: its revision guards the write that follows. */
export const readLearningProfile = () => platformFetch<LearningProfileView>("/learning-profile");

export function tutorLeadOf(profile: Pick<LearningProfileView, "preferences"> | null): TutorLead | null {
  const value = profile?.preferences?.tutor_lead;
  return value === "lead_every_section" ||
    value === "kick_off_each_lesson" ||
    value === "only_when_asked"
    ? value
    : null;
}

/** Save the tutor lead level next to the other preferences, keeping the availability. */
export async function setTutorLead(level: TutorLead): Promise<LearningProfileView> {
  const profile = await readLearningProfile();
  const saved = await platformFetch<LearningProfileView>("/learning-profile", {
    method: "PUT",
    revision: profile.revision,
    body: {
      availability: profile.availability,
      preferences: { ...profile.preferences, tutor_lead: level },
    },
  });
  invalidateLearnerCache("/learning-profile");
  return saved;
}
