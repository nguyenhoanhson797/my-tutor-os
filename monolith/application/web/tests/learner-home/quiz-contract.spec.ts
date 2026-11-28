import { describe, expect, it } from "vitest";

import type { QuizAnswers, QuizCard } from "@/contracts/generated/quiz-card";
import quizSchema from "@/contracts/schema/quiz-card.json";
import { readQuizCard, readQuizResult } from "@/shared/chat/quiz";
import type { QuizResult } from "@/shared/chat/quiz";

/*
 * The backend's quiz samples, copied from its own tests and from what quiz.present and quiz.grade
 * return (learner_service.py, test_learner_quiz.py). Each is typed against the generated contract,
 * so a field the schema does not name fails the type check; the shape checks below read the schema
 * file itself, so a required field that is missing fails the test.
 */

/** What quiz.present returns and emits as the `quiz` event. */
const BACKEND_CARD = {
  type: "quiz",
  quiz_id: "quiz-1",
  title: "Quick check: Variables",
  lesson_ref: { enrollment_id: "enrollment-1", lesson_id: "lesson-1" },
  questions: [
    {
      id: "block-1",
      kind: "choice",
      prompt: "Which line assigns a value?",
      options: [
        { id: "a", text: "x = 3" },
        { id: "b", text: "x == 3" },
      ],
      source_block_id: "block-1",
    },
    {
      id: "block-2",
      kind: "short",
      prompt: "Fill in the blank: Each variable holds a ____ value.",
      source_block_id: "block-2",
    },
  ],
} satisfies QuizCard;

/** What quiz.grade returns for the card above, and what the `quiz_result` event carries. */
const BACKEND_RESULT = {
  type: "quiz_result",
  quiz_id: "quiz-1",
  title: "Quick check: Variables",
  results: [
    {
      question_id: "block-1",
      verdict: "correct",
      feedback: "Correct",
      recorded: true,
      pointer: { lesson_id: "lesson-1", block_id: "block-1", quote: "x = 3" },
    },
    {
      question_id: "block-2",
      verdict: "partial",
      feedback: "Partly right",
      recorded: false,
      pointer: { lesson_id: "lesson-1", block_id: "block-2", quote: "Each variable holds a value." },
    },
  ],
  summary: { total: 2, correct: 1, partial: 1, incorrect: 0, score: 0.75 },
} satisfies QuizResult;

/** The answers turn the learner sends back: one choice, one short answer. */
const SUBMITTED = {
  type: "quiz_answers",
  quiz_id: "quiz-1",
  answers: [
    { question_id: "block-1", choice_id: "a" },
    { question_id: "block-2", text: "number" },
  ],
} satisfies QuizAnswers;

interface SchemaNode {
  required?: readonly string[];
  properties: Record<string, unknown>;
}

const defs = quizSchema.$defs as unknown as Record<string, SchemaNode>;
const cardNode = defs.QuizCard;

/**
 * A value carries only fields the schema names, and every required one. An optional field may be
 * absent, so a short question has no `options`.
 */
function expectShape(value: object, node: SchemaNode) {
  const named = Object.keys(node.properties);
  for (const key of Object.keys(value)) expect(named).toContain(key);
  for (const key of node.required ?? []) expect(value).toHaveProperty(key);
}

describe("backend quiz card against the contract", () => {
  it("reads the backend card into the card type without changing it", () => {
    expect(readQuizCard(BACKEND_CARD)).toEqual(BACKEND_CARD);
  });

  it("carries only the fields the schema names, at every level", () => {
    expectShape(BACKEND_CARD, cardNode);
    expectShape(BACKEND_CARD.lesson_ref, cardNode.properties.lesson_ref as SchemaNode);
    for (const question of BACKEND_CARD.questions) {
      expectShape(question, defs.QuizQuestion);
      for (const option of question.options ?? []) expectShape(option, defs.QuizOption);
    }
  });

  it("refuses a card the schema does not allow", () => {
    expect(readQuizCard({ ...BACKEND_CARD, type: "quiz_answers" })).toBeNull();
    expect(readQuizCard({ ...BACKEND_CARD, lesson_ref: { lesson_id: "lesson-1" } })).toBeNull();
    expect(readQuizCard({ ...BACKEND_CARD, questions: [] })).toBeNull();
    // One malformed question refuses the whole card: rendering part of a quiz would hide questions.
    const broken = { ...BACKEND_CARD.questions[0], options: [] };
    expect(readQuizCard({ ...BACKEND_CARD, questions: [broken, BACKEND_CARD.questions[1]] })).toBeNull();
  });

  it("drops the backend's internal grading fields from a question", () => {
    const withInternals = {
      ...BACKEND_CARD,
      questions: BACKEND_CARD.questions.map(question => ({
        ...question,
        block_type: "quiz.single_choice",
        key: { choice_id: "a" },
        quote: "x = 3",
      })),
    };
    const card = readQuizCard(withInternals);
    expect(card).toEqual(BACKEND_CARD);
    expect(JSON.stringify(card)).not.toContain("choice_id");
  });
});

describe("backend quiz result against the contract", () => {
  it("reads the backend grade into the result type without changing it", () => {
    expect(readQuizResult(BACKEND_RESULT)).toEqual(BACKEND_RESULT);
  });

  it("carries only the verdict fields the schema names", () => {
    for (const verdict of BACKEND_RESULT.results) {
      expectShape(verdict, defs.QuizVerdict);
      expectShape(verdict.pointer, defs.QuizVerdict.properties.pointer as SchemaNode);
    }
  });

  it("refuses a grade with an unknown verdict or a verdict without its pointer", () => {
    const [first, second] = BACKEND_RESULT.results;
    expect(readQuizResult({ ...BACKEND_RESULT, results: [first, { ...second, verdict: "maybe" }] })).toBeNull();
    expect(readQuizResult({ ...BACKEND_RESULT, results: [first, { ...second, pointer: undefined }] })).toBeNull();
  });

  it("refuses a grade whose summary is missing a count", () => {
    expect(
      readQuizResult({ ...BACKEND_RESULT, summary: { total: 2, correct: 1, partial: 1, incorrect: 0 } }),
    ).toBeNull();
  });
});

describe("learner submit against the contract", () => {
  it("carries only the fields the schema names for the answers turn", () => {
    expectShape(SUBMITTED, defs.QuizAnswers);
    for (const answer of SUBMITTED.answers) expectShape(answer, defs.QuizAnswer);
  });
});
