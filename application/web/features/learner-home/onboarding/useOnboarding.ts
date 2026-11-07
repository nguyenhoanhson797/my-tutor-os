"use client";

import { useCallback, useEffect, useState } from "react";

import { settle } from "../api";
import { fetchMemoryPreferences, fetchOnboarding, saveOnboarding } from "../memory/api";
import type { OnboardingInput, PaceInput, TutorLead } from "../memory/types";

export type OnboardingStatus = "loading" | "pending" | "done" | "skipped" | "unavailable";

export interface OnboardingModel {
  status: OnboardingStatus;
  tutorLead: TutorLead | null;
  /** Whether answers about the learner may be stored. Read with the state, never assumed. */
  personalization: boolean;
  finish: (input: { pace?: PaceInput; tutor_lead?: TutorLead }) => Promise<void>;
  skip: () => Promise<void>;
}

interface Loaded {
  status: OnboardingStatus;
  tutorLead: TutorLead | null;
  personalization: boolean;
}

/**
 * Whether the home opens the onboarding flow by itself: only a brand-new learner, who has not
 * finished or skipped it and has no enrollments, goals or home conversations yet.
 */
export function shouldAutoStart(input: {
  state: "done" | "skipped" | null;
  enrollments: readonly unknown[];
  goals: readonly unknown[];
  conversations: readonly unknown[];
}): boolean {
  return (
    input.state === null &&
    input.enrollments.length === 0 &&
    input.goals.length === 0 &&
    input.conversations.length === 0
  );
}

/**
 * The learner's onboarding state. A failed read is `unavailable`, which the home treats like
 * `done`: a broken request never blocks the home.
 */
export function useOnboarding(): OnboardingModel {
  const [loaded, setLoaded] = useState<Loaded>({
    status: "loading",
    tutorLead: null,
    personalization: true,
  });

  useEffect(() => {
    let active = true;
    void (async () => {
      const [view, preferences] = await Promise.all([
        settle(fetchOnboarding()),
        settle(fetchMemoryPreferences()),
      ]);
      if (!active) return;
      if (!view.ok || !preferences.ok) {
        setLoaded({ status: "unavailable", tutorLead: null, personalization: true });
        return;
      }
      setLoaded({
        status: view.value.state ?? "pending",
        tutorLead: view.value.tutor_lead,
        personalization: preferences.value.personalization,
      });
    })();
    return () => {
      active = false;
    };
  }, []);

  const send = useCallback(async (input: OnboardingInput) => {
    const saved = await saveOnboarding(input);
    setLoaded(current => ({
      ...current,
      status: saved.state ?? input.state,
      tutorLead: saved.tutor_lead,
    }));
  }, []);

  const finish = useCallback(
    (input: { pace?: PaceInput; tutor_lead?: TutorLead }) => send({ state: "done", ...input }),
    [send],
  );
  const skip = useCallback(() => send({ state: "skipped" }), [send]);

  return {
    status: loaded.status,
    tutorLead: loaded.tutorLead,
    personalization: loaded.personalization,
    finish,
    skip,
  };
}
