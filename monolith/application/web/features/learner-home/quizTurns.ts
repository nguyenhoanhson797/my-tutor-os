import type { QuizAnswer, QuizResult, QuizTurnState } from "@/shared/chat/quiz";

import type { ChatMessage } from "./chatTypes";

/**
 * The quiz card's state rides on the turn that presented it: a `quiz` event
 * attaches the card, the learner's submit locks it, and a `quiz_result` event —
 * which may arrive in a later turn — grades it. These updates keep that walk
 * over the thread out of the hook that drives the stream, so the card's rules
 * read in one place.
 */

/** The verdicts belong to the card they grade, which may sit in an earlier turn. */
export function withQuizResult(result: QuizResult) {
  return (messages: ChatMessage[]): ChatMessage[] =>
    messages.some(message => message.quiz?.card.quiz_id === result.quiz_id)
      ? messages.map(message =>
          message.quiz?.card.quiz_id === result.quiz_id
            ? { ...message, quiz: { ...message.quiz, result, failed: false } }
            : message,
        )
      : messages;
}

/** A submitted quiz whose turn ended without a verdict cannot be checked; the card says so. */
export function withUngradedQuizzesFailed() {
  return (messages: ChatMessage[]): ChatMessage[] =>
    messages.some(message => message.quiz?.answers && !message.quiz.result && !message.quiz.failed)
      ? messages.map(message =>
          message.quiz?.answers && !message.quiz.result && !message.quiz.failed
            ? { ...message, quiz: { ...message.quiz, failed: true } }
            : message,
        )
      : messages;
}

/**
 * A quiz submit the server never accepted: no turn exists to grade it, so the card drops the
 * locked answers and shows the failure while its questions stay open to edit and send again.
 */
export function withQuizSubmitFailed(quizId: string) {
  return (messages: ChatMessage[]): ChatMessage[] =>
    messages.map(message =>
      message.quiz?.card.quiz_id === quizId && !message.quiz.result
        ? { ...message, quiz: { card: message.quiz.card, failed: true } }
        : message,
    );
}

/** The session state after a rejected submit: nothing is waiting to be graded, so the card is open. */
export function withQuizSubmitFailedState(quizId: string) {
  return (previous: QuizTurnState): QuizTurnState => {
    if (previous.results[quizId]) return previous;
    const submitted = { ...previous.submitted };
    delete submitted[quizId];
    return { ...previous, submitted, failed: { ...previous.failed, [quizId]: true } };
  };
}

/** The session state when a submitted turn ends with no verdict: every open card is marked failed. */
export function withUngradedFailedState(previous: QuizTurnState): QuizTurnState {
  const open = Object.keys(previous.submitted).filter(
    quizId => !previous.results[quizId] && !previous.failed[quizId],
  );
  if (!open.length) return previous;
  const failed = { ...previous.failed };
  for (const quizId of open) failed[quizId] = true;
  return { ...previous, failed };
}

/** The session state when a submit (or resubmit) starts: it waits for a grade and its failure clears. */
export function withQuizSubmittedState(quizId: string, answers: QuizAnswer[]) {
  return (previous: QuizTurnState): QuizTurnState => {
    const failed = { ...previous.failed };
    delete failed[quizId];
    return { ...previous, submitted: { ...previous.submitted, [quizId]: answers }, failed };
  };
}

/** The learner submits a card: it locks at once, and a retry clears its previous failure. */
export function withQuizAnswers(quizId: string, answers: QuizAnswer[]) {
  return (messages: ChatMessage[]): ChatMessage[] =>
    messages.map(message =>
      message.quiz?.card.quiz_id === quizId &&
      !message.quiz.result &&
      (!message.quiz.answers || message.quiz.failed)
        ? { ...message, quiz: { ...message.quiz, answers, failed: false } }
        : message,
    );
}
