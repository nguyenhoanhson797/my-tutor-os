/**
 * The quiz card and turn types, shared by the learner chat transport and the card.
 *
 * These mirror the shared contract (quiz.present / quiz.grade) field for field. Keep the
 * names identical to the backend: `quiz` and `quiz_result` events, `quiz_answers` turn.
 * A card never carries answer keys; verdicts arrive only after grading.
 */

export type QuizQuestionKind = "choice" | "short";

export interface QuizOption {
  id: string;
  text: string;
}

export interface QuizQuestion {
  id: string;
  kind: QuizQuestionKind;
  prompt: string;
  /** Present for `choice` questions only. */
  options?: QuizOption[];
  source_block_id: string;
}

/** The `quiz` chat event: the card the learner answers. */
export interface QuizCard {
  quiz_id: string;
  title: string;
  lesson_ref?: { lesson_id: string } | null;
  questions: QuizQuestion[];
}

/** One answer. A `choice` question carries `choice_id`; a `short` question carries `text`. */
export interface QuizAnswer {
  question_id: string;
  choice_id?: string;
  text?: string;
}

/** One quiz card in the chat, from its `quiz` event until its verdicts arrive. */
export interface ChatQuiz {
  card: QuizCard;
  /** Lesson pointers resolve against this enrollment; null when the thread has none. */
  enrollmentId: string | null;
  /** Set once the learner submits: the card locks and shows the checking state. */
  answers?: QuizAnswer[];
  /** Set by the `quiz_result` event for this quiz. */
  result?: QuizResult;
  /** The turn ended without a verdict for the submitted answers. */
  failed?: boolean;
}

/** The structured user turn a submit sends. */
export interface QuizAnswersTurn {
  type: "quiz_answers";
  quiz_id: string;
  answers: QuizAnswer[];
}

export type QuizVerdictLabel = "correct" | "partial" | "incorrect";

export interface QuizPointer {
  lesson_id: string;
  block_id: string;
  quote: string;
}

export interface QuizVerdict {
  question_id: string;
  verdict: QuizVerdictLabel;
  feedback: string;
  pointer?: QuizPointer | null;
}

/** The `quiz_result` chat event: per-question verdicts and the summary score. */
export interface QuizResult {
  quiz_id: string;
  verdicts: QuizVerdict[];
  summary: { correct: number; total: number };
}

const VERDICTS: readonly QuizVerdictLabel[] = ["correct", "partial", "incorrect"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Reads a `quiz` event payload. A malformed card is dropped rather than rendered with
 * missing fields; a choice question with no options is also dropped.
 */
export function readQuizCard(payload: unknown): QuizCard | null {
  if (!isRecord(payload)) return null;
  const quizId = text(payload.quiz_id);
  if (!quizId || !Array.isArray(payload.questions)) return null;
  const questions: QuizQuestion[] = [];
  for (const raw of payload.questions) {
    if (!isRecord(raw)) continue;
    const id = text(raw.id);
    const prompt = text(raw.prompt);
    const sourceBlockId = text(raw.source_block_id);
    if (!id || !prompt) continue;
    if (raw.kind === "short") {
      questions.push({ id, kind: "short", prompt, source_block_id: sourceBlockId });
      continue;
    }
    if (raw.kind !== "choice" || !Array.isArray(raw.options)) continue;
    const options = raw.options
      .map(option =>
        isRecord(option) ? { id: text(option.id), text: text(option.text) } : { id: "", text: "" },
      )
      .filter(option => option.id && option.text);
    if (!options.length) continue;
    questions.push({ id, kind: "choice", prompt, options, source_block_id: sourceBlockId });
  }
  if (!questions.length) return null;
  const lessonId = isRecord(payload.lesson_ref) ? text(payload.lesson_ref.lesson_id) : "";
  return {
    quiz_id: quizId,
    title: text(payload.title),
    lesson_ref: lessonId ? { lesson_id: lessonId } : null,
    questions,
  };
}

/** Reads a `quiz_result` event payload. Verdicts with an unknown label are dropped. */
export function readQuizResult(payload: unknown): QuizResult | null {
  if (!isRecord(payload)) return null;
  const quizId = text(payload.quiz_id);
  if (!quizId || !Array.isArray(payload.verdicts)) return null;
  const verdicts: QuizVerdict[] = [];
  for (const raw of payload.verdicts) {
    if (!isRecord(raw)) continue;
    const questionId = text(raw.question_id);
    const verdict = VERDICTS.find(label => label === raw.verdict);
    if (!questionId || !verdict) continue;
    const pointer = isRecord(raw.pointer)
      ? {
          lesson_id: text(raw.pointer.lesson_id),
          block_id: text(raw.pointer.block_id),
          quote: text(raw.pointer.quote),
        }
      : null;
    verdicts.push({
      question_id: questionId,
      verdict,
      feedback: text(raw.feedback),
      pointer: pointer?.lesson_id && pointer.block_id ? pointer : null,
    });
  }
  const summary = isRecord(payload.summary) ? payload.summary : {};
  const correct = typeof summary.correct === "number" ? summary.correct : 0;
  const total = typeof summary.total === "number" ? summary.total : verdicts.length;
  return { quiz_id: quizId, verdicts, summary: { correct, total } };
}
