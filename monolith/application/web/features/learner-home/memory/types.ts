export type MemoryCategory = "profile" | "preferences" | "scope" | "recent";

/** `user` is what the learner said; `noticed` is what the agent saved on its own. */
export type MemorySource = "user" | "noticed";

export type TutorLead =
  | "lead_every_section"
  | "kick_off_each_lesson"
  | "only_when_asked";

export const TUTOR_LEADS: readonly TutorLead[] = [
  "lead_every_section",
  "kick_off_each_lesson",
  "only_when_asked",
];

/** GET /onboarding. `state` is null until the learner finishes or skips. */
export interface OnboardingView {
  state: "done" | "skipped" | null;
  tutor_lead: TutorLead | null;
}

/** Weekdays count from Monday: 0 is Monday, 6 is Sunday. */
export interface PaceInput {
  minutes: number;
  weekdays: number[];
}

export interface OnboardingInput {
  state: "done" | "skipped";
  pace?: PaceInput;
  tutor_lead?: TutorLead;
}

export type EvidenceKind = "attempt" | "evidence" | "activity" | "chat";

export interface EvidenceRef {
  kind: EvidenceKind;
  id: string;
}

/** One L3 fact, as GET /memory returns it. */
export interface MemoryFactView {
  id: string;
  category: MemoryCategory;
  source: MemorySource;
  text: string;
  confidence: number;
  user_confirmed: boolean;
  provenance: Record<string, unknown>;
  revision: number;
  created_at?: string;
  updated_at: string;
}

/** One L2 course note, as GET /memory/notes returns it. */
export interface MemoryNoteView {
  id: string;
  enrollment_id: string;
  text: string;
  sources: EvidenceRef[];
  edited_by_user: boolean;
  revision: number;
  created_at?: string;
  updated_at: string;
}

export interface MemoryGroups {
  about: MemoryFactView[];
  learning: MemoryFactView[];
  lately: { facts: MemoryFactView[]; notes: MemoryNoteView[] };
}

/** The facts a learner may add by hand. `recent` is written by the agent only. */
export type AddableCategory = Exclude<MemoryCategory, "recent">;
