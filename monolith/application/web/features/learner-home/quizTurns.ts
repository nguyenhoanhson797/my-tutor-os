import type { QuizAnswer, QuizResult } from "@/shared/chat/quiz";

import type { ChatMessage } from "./useLearnerChat";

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

/** The learner submits a card: it locks at once. Only a card not already submitted is locked. */
export function withQuizAnswers(quizId: string, answers: QuizAnswer[]) {
  return (messages: ChatMessage[]): ChatMessage[] =>
    messages.map(message =>
      message.quiz?.card.quiz_id === quizId && !message.quiz.answers
        ? { ...message, quiz: { ...message.quiz, answers } }
        : message,
    );
}
