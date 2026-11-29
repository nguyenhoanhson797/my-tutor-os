import type { AskUserQuestion, ChatMessage } from "./chatTypes";
import type { TurnAskUserView } from "./types";

/** The `ask_user` payload as a card. Empty or unknown options are dropped. */
export function readQuestion(payload: Record<string, unknown>): AskUserQuestion | null {
  const text = typeof payload.question === "string" ? payload.question.trim() : "";
  if (!text) return null;
  const options = Array.isArray(payload.options)
    ? payload.options
        .filter((option): option is string => typeof option === "string" && !!option.trim())
        .map(option => option.trim())
        .slice(0, 5)
    : [];
  return { text, options };
}

/**
 * A stored turn's `ask_user`, as the card and whether a later turn closed it.
 * The server marks every question but the newest turn's closed, so a reloaded
 * thread draws the same card without letting an old one send a second answer.
 */
export function readStoredQuestion(
  payload: TurnAskUserView | undefined,
): { question: AskUserQuestion; answered: boolean } | null {
  if (!payload) return null;
  const question = readQuestion({ question: payload.question, options: payload.options });
  return question ? { question, answered: payload.closed === true } : null;
}

/**
 * A card is answerable only while it is the newest message. Anything after it —
 * the learner's answer, a later turn, or a restored thread — closes it, so a
 * stale card cannot send a second answer.
 */
export function closeQuestions(messages: ChatMessage[]): ChatMessage[] {
  const last = messages.length - 1;
  return messages.map((message, index) =>
    message.question && index < last ? { ...message, answered: true } : message,
  );
}
