/**
 * The quiz wire types and their readers, shared by the learner chat transport and the card.
 *
 * The card, its questions and options, the answers turn, each verdict and the grade result are
 * the types `contracts/generated/quiz-card.ts` generates from `contracts/schema/quiz-card.json`;
 * they are not declared again here. The schema is the single definition, so a field added on the
 * backend reaches this file by regenerating, never by editing it.
 *
 * A card never carries answer keys, and a malformed card or verdict is dropped whole rather than
 * rendered with missing fields.
 */
import type {
  QuizAnswer,
  QuizCard,
  QuizOption,
  QuizQuestion,
  QuizResult,
  QuizVerdict,
} from "@/contracts/generated/quiz-card";

export type {
  QuizAnswer,
  QuizAnswers,
  QuizCard,
  QuizOption,
  QuizQuestion,
  QuizResult,
  QuizVerdict,
} from "@/contracts/generated/quiz-card";

/** One quiz card in the chat, from its `quiz` event until its verdicts arrive. */
export interface ChatQuiz {
  card: QuizCard;
  /** Set once the learner submits: the card locks and shows the checking state. */
  answers?: QuizAnswer[];
  /** Set by the `quiz_result` event for this quiz. */
  result?: QuizResult;
  /** The submit was rejected or the turn ended without a verdict; the card says it was not checked. */
  failed?: boolean;
}

/**
 * What this session did with the quiz cards it saw, keyed by quiz id rather than by message.
 *
 * The live chat carries this on each message already. A lesson thread draws its stored turns
 * from the thread view, where the card and its verdicts sit on different turns, and clears
 * the live messages once a turn is stored; the state by id is what keeps a submitted card's
 * answers and its verdict drawn after that.
 */
export interface QuizTurnState {
  /** The answers a card this session submitted. */
  submitted: Record<string, QuizAnswer[]>;
  /** The verdicts that arrived for a card. */
  results: Record<string, QuizResult>;
  /** A submitted card that was not checked: its submit was rejected or its turn ended without a verdict. */
  failed: Record<string, true>;
}

export const EMPTY_QUIZ_TURN_STATE: QuizTurnState = { submitted: {}, results: {}, failed: {} };

/**
 * One card with this session's submit and verdicts applied. `fallback` is what the stored thread
 * view says about the card, used when no live event has produced a verdict yet.
 */
export function applyQuizTurn(
  quiz: ChatQuiz,
  state: QuizTurnState,
  fallback: { result?: QuizResult; failed?: boolean } = {},
): ChatQuiz {
  const quizId = quiz.card.quiz_id;
  const result = state.results[quizId] ?? quiz.result ?? fallback.result;
  const submitted = state.submitted[quizId] ?? quiz.answers;
  // A graded card is locked even when this session did not send the answers, as a reloaded
  // home card is; an unanswered one stays open.
  const answers = submitted ?? (result ? [] : undefined);
  const failed = !result && Boolean(state.failed[quizId] ?? quiz.failed ?? fallback.failed);
  return {
    card: quiz.card,
    ...(answers ? { answers } : {}),
    ...(result ? { result } : {}),
    ...(failed ? { failed } : {}),
  };
}

const VERDICTS: readonly QuizVerdict["verdict"][] = ["correct", "partial", "incorrect"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A string as sent, or null when the field is not a string. */
function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** A string that is not blank, or null. Identifiers and required text go through this. */
function filled(value: unknown): string | null {
  const raw = text(value);
  return raw && raw.trim() ? raw : null;
}

function count(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

function readOption(raw: unknown): QuizOption | null {
  if (!isRecord(raw)) return null;
  const id = filled(raw.id);
  const label = text(raw.text);
  return id && label !== null ? { id, text: label } : null;
}

function readQuestion(raw: unknown): QuizQuestion | null {
  if (!isRecord(raw)) return null;
  const id = filled(raw.id);
  const prompt = filled(raw.prompt);
  const sourceBlockId = filled(raw.source_block_id);
  if (!id || !prompt || !sourceBlockId) return null;
  if (raw.kind === "short") return { id, kind: "short", prompt, source_block_id: sourceBlockId };
  if (raw.kind !== "choice" || !Array.isArray(raw.options) || !raw.options.length) return null;
  const options: QuizOption[] = [];
  for (const entry of raw.options) {
    const option = readOption(entry);
    if (!option) return null;
    options.push(option);
  }
  return { id, kind: "choice", prompt, options, source_block_id: sourceBlockId };
}

/**
 * Reads a `quiz` event payload. A card with any malformed question, or without its lesson
 * reference, is refused: rendering part of a quiz would hide what the learner was asked.
 */
export function readQuizCard(payload: unknown): QuizCard | null {
  if (!isRecord(payload) || payload.type !== "quiz" || !Array.isArray(payload.questions)) return null;
  const ref = isRecord(payload.lesson_ref) ? payload.lesson_ref : null;
  const quizId = filled(payload.quiz_id);
  const title = text(payload.title);
  const enrollmentId = filled(ref?.enrollment_id);
  const lessonId = filled(ref?.lesson_id);
  if (!quizId || title === null || !enrollmentId || !lessonId || !payload.questions.length) return null;
  const questions: QuizQuestion[] = [];
  for (const raw of payload.questions) {
    const question = readQuestion(raw);
    if (!question) return null;
    questions.push(question);
  }
  return {
    type: "quiz",
    quiz_id: quizId,
    title,
    lesson_ref: { enrollment_id: enrollmentId, lesson_id: lessonId },
    questions,
  };
}

function readVerdict(raw: unknown): QuizVerdict | null {
  if (!isRecord(raw) || !isRecord(raw.pointer)) return null;
  const questionId = filled(raw.question_id);
  const verdict = VERDICTS.find(label => label === raw.verdict);
  const feedback = text(raw.feedback);
  const recorded = typeof raw.recorded === "boolean" ? raw.recorded : null;
  const lessonId = filled(raw.pointer.lesson_id);
  const blockId = filled(raw.pointer.block_id);
  const quote = text(raw.pointer.quote);
  if (!questionId || !verdict || feedback === null || recorded === null) return null;
  if (!lessonId || !blockId || quote === null) return null;
  return {
    question_id: questionId,
    verdict,
    feedback,
    recorded,
    pointer: { lesson_id: lessonId, block_id: blockId, quote },
  };
}

/**
 * Reads a `quiz_result` event payload. A grade with any malformed verdict is refused, so the card
 * never shows a verdict it cannot stand behind; it then reads as not checked.
 */
export function readQuizResult(payload: unknown): QuizResult | null {
  if (!isRecord(payload) || payload.type !== "quiz_result") return null;
  if (!Array.isArray(payload.results) || !isRecord(payload.summary)) return null;
  const summary = payload.summary;
  const quizId = filled(payload.quiz_id);
  const title = text(payload.title);
  const total = count(summary.total);
  const correct = count(summary.correct);
  const partial = count(summary.partial);
  const incorrect = count(summary.incorrect);
  const score = count(summary.score);
  if (!quizId || title === null) return null;
  if (total === null || correct === null || partial === null || incorrect === null || score === null) {
    return null;
  }
  const results: QuizVerdict[] = [];
  for (const raw of payload.results) {
    const verdict = readVerdict(raw);
    if (!verdict) return null;
    results.push(verdict);
  }
  return {
    type: "quiz_result",
    quiz_id: quizId,
    title,
    results,
    summary: { total, correct, partial, incorrect, score },
  };
}
