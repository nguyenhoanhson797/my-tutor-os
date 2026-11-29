import type { TFunction } from "i18next";

import { activityFrom } from "@/shared/chat/storedActivity";
import { readNavigations, readRemembered } from "@/shared/chat/navigation";
import { readProposal } from "@/shared/chat/proposal";

import { newId } from "./ids";
import { readStoredQuestion } from "./question";
import type { ChatMessage } from "./useLearnerChat";
import { dateKeyInZone } from "./time";
import type {
  ConversationView,
  EnrollmentSummaryView,
  HomeConversationView,
} from "./types";

const MAX_SUGGESTIONS = 3;

/**
 * The home thread for today: the newest conversation whose latest activity (or
 * its creation, when it has no turn yet) falls on today's calendar date in the
 * learner's zone.
 */
export function pickTodayConversation(
  items: HomeConversationView[],
  now: Date,
  zone?: string,
): HomeConversationView | null {
  const today = dateKeyInZone(now, zone);
  let best: HomeConversationView | null = null;
  let bestAt = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    const at = new Date(item.last_message_at ?? item.created_at);
    const time = at.getTime();
    if (Number.isNaN(time) || dateKeyInZone(at, zone) !== today) continue;
    if (time > bestAt) {
      best = item;
      bestAt = time;
    }
  }
  return best;
}

/** A stored thread as chat bubbles. The assistant is the only non-user role. */
export function toChatMessages(view: ConversationView): ChatMessage[] {
  return view.messages.map((message, index) => {
    // A conversation view that only carries text keeps rendering its answer;
    // a persisted activity payload, when one is present, renders its rows.
    const timeline = activityFrom((message as { activity?: unknown }).activity);
    // A pending card comes back as a card, and the buttons and memory the answer produced come back too.
    const proposal = readProposal(message.proposal);
    const remembered = readRemembered(message.remembered);
    const navigations = readNavigations(message.navigations);
    // A question came back with the turn, so the reloaded thread draws its card;
    // the server's `closed` flag closes a card a later turn followed.
    const storedQuestion = readStoredQuestion(message.ask_user);
    return {
      key: `${view.id}:${index}`,
      role: message.role === "user" ? "user" : "ai",
      content: message.content,
      ...(timeline ? { timeline } : {}),
      ...(proposal ? { proposal, proposalReady: true } : {}),
      ...(remembered.length ? { remembered } : {}),
      ...(navigations.length ? { navigations } : {}),
      ...(storedQuestion
        ? { question: storedQuestion.question, answered: storedQuestion.answered }
        : {}),
    };
  });
}

/** Starter prompts for the home composer, at most three, study prompt first. */
export function suggestedPrompts(
  enrollments: EnrollmentSummaryView[] | null,
  t: TFunction,
): string[] {
  const prompts = [t("What should I study today?")];
  const lesson = enrollments?.find(enrollment => enrollment.current_lesson_title)
    ?.current_lesson_title;
  if (lesson) {
    prompts.push(t("Quiz me on {{lesson}}", { lesson }));
    prompts.push(t("Explain {{lesson}} another way", { lesson }));
  }
  return prompts.slice(0, MAX_SUGGESTIONS);
}

/** A client-side id for a new home thread; the server adopts it on the first turn. */
export function newConversationId(): string {
  return newId();
}
