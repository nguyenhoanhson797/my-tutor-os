import { describe, expect, it } from "vitest";
import type { TFunction } from "i18next";

import {
  newConversationId,
  pickTodayConversation,
  suggestedPrompts,
  toChatMessages,
} from "@/features/learner-home/homeThreads";
import type { EnrollmentSummaryView, HomeConversationView } from "@/features/learner-home/types";
import { toStoredTurns } from "@/features/tutor/useLessonThread";

const t = ((key: string, values?: Record<string, unknown>) =>
  values
    ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
    : key) as unknown as TFunction;

function thread(
  id: string,
  created_at: string,
  last_message_at: string | null,
): HomeConversationView {
  return { id, created_at, last_message_at, title: "", turns: 1 };
}

const now = new Date("2026-11-06T02:00:00Z");

describe("pickTodayConversation", () => {
  it("uses the learner zone to decide which calendar day an item falls on", () => {
    const item = thread("c1", "2026-11-05T19:00:00Z", "2026-11-05T20:00:00Z");

    // 02:00Z is 18:00 on 5 Nov in Los Angeles, and 20:00Z is 12:00 on 5 Nov.
    expect(pickTodayConversation([item], now, "America/Los_Angeles")).toBe(item);
    // In UTC the same instants fall on 6 Nov and 5 Nov, so the item is not today.
    expect(pickTodayConversation([item], now, "UTC")).toBeNull();
  });

  it("picks the newest item by timestamp, not by list position", () => {
    // The newest item sits in the middle of the list, so "first match" and
    // "last match" both return the wrong thread.
    const middle = thread("middle", "2026-11-05T19:00:00Z", "2026-11-05T19:30:00Z");
    const newest = thread("newest", "2026-11-05T19:10:00Z", "2026-11-05T20:45:00Z");
    const oldest = thread("oldest", "2026-11-05T18:50:00Z", "2026-11-05T19:05:00Z");

    expect(pickTodayConversation([middle, newest, oldest], now, "America/Los_Angeles")).toBe(
      newest,
    );
  });

  it("falls back to created_at when a thread has no turns yet", () => {
    const fresh = thread("fresh", "2026-11-05T21:00:00Z", null);

    expect(pickTodayConversation([fresh], now, "America/Los_Angeles")).toBe(fresh);
  });
});

describe("suggestedPrompts", () => {
  it("offers only the study prompt when there is no enrollment", () => {
    expect(suggestedPrompts(null, t)).toEqual(["What should I study today?"]);
  });

  it("adds the quiz and re-explain prompts for the current lesson", () => {
    const enrollments = [
      {
        id: "e1",
        current_lesson_title: "Closures",
      },
    ] as unknown as EnrollmentSummaryView[];

    expect(suggestedPrompts(enrollments, t)).toEqual([
      "What should I study today?",
      "Quiz me on Closures",
      "Explain Closures another way",
    ]);
  });
});

describe("toChatMessages", () => {
  it("maps the user and assistant turns with stable keys", () => {
    expect(
      toChatMessages({
        id: "c1",
        course_id: null,
        messages: [
          { role: "user", content: "hi" },
          { role: "assistant", content: "hello" },
        ],
      }),
    ).toEqual([
      { key: "c1:0", role: "user", content: "hi" },
      { key: "c1:1", role: "ai", content: "hello" },
    ]);
  });

  // A reload used to rebuild the turn from its text alone, so an ask_user card
  // disappeared; the question it asked must come back with it.
  it("keeps the question and options a stored home turn asked", () => {
    const [message] = toChatMessages({
      id: "c1",
      course_id: null,
      messages: [
        {
          role: "assistant",
          content: "",
          ask_user: {
            question: "Which level should it start at?",
            options: ["Beginner", "Advanced"],
            closed: false,
          },
        },
      ],
    });

    expect(message.question).toEqual({
      text: "Which level should it start at?",
      options: ["Beginner", "Advanced"],
    });
    expect(message.answered).toBe(false);
  });

  // The server closes every question but the newest turn's; a reloaded card must
  // stay closed or it would send a second answer.
  it("closes a stored home question that a later turn followed", () => {
    const [message] = toChatMessages({
      id: "c2",
      course_id: null,
      messages: [
        {
          role: "assistant",
          content: "",
          ask_user: { question: "Which level?", options: ["Beginner"], closed: true },
        },
        { role: "user", content: "Beginner" },
      ],
    });

    expect(message.question).toEqual({ text: "Which level?", options: ["Beginner"] });
    expect(message.answered).toBe(true);
  });

  // The card the turn presented comes back in its stored shape; a reload used to drop it, so the
  // home chat drew no card where the lesson thread did.
  const card = {
    type: "quiz",
    quiz_id: "quiz-1",
    title: "Quick check",
    lesson_ref: { enrollment_id: "e1", lesson_id: "l1" },
    questions: [{ id: "qa", kind: "short", prompt: "What is 2 + 2?", source_block_id: "b1" }],
  };
  const verdict = {
    type: "quiz_result",
    quiz_id: "quiz-1",
    title: "Quick check",
    results: [
      {
        question_id: "qa",
        verdict: "correct",
        feedback: "Four.",
        recorded: true,
        pointer: { lesson_id: "l1", block_id: "b1", quote: "Two plus two is four." },
      },
    ],
    summary: { total: 1, correct: 1, partial: 0, incorrect: 0, score: 1 },
  };

  it("draws a stored home quiz card that no verdict has graded yet, open to answer", () => {
    const [message] = toChatMessages({
      id: "c3",
      course_id: null,
      messages: [{ role: "assistant", content: "Quick check.", quiz: card }],
    });

    expect(message.quiz?.card.quiz_id).toBe("quiz-1");
    expect(message.quiz?.answers).toBeUndefined();
    expect(message.quiz?.result).toBeUndefined();
  });

  it("locks a stored card whose verdict arrives on a later turn", () => {
    const [presented, , graded] = toChatMessages({
      id: "c4",
      course_id: null,
      messages: [
        { role: "assistant", content: "Quick check.", quiz: card },
        { role: "user", content: "4" },
        { role: "assistant", content: "Checked.", quiz_results: [verdict] },
      ],
    });

    expect(presented.quiz?.card.quiz_id).toBe("quiz-1");
    expect(presented.quiz?.answers).toEqual([]);
    expect(presented.quiz?.result?.summary.correct).toBe(1);
    expect(graded.quiz).toBeUndefined();
  });

  it("leaves out a stored card that is not of the wire shape", () => {
    const [message] = toChatMessages({
      id: "c5",
      course_id: null,
      messages: [{ role: "assistant", content: "Quick check.", quiz: { type: "quiz" } }],
    });

    expect(message.quiz).toBeUndefined();
    expect(message.content).toBe("Quick check.");
  });
});

describe("toStoredTurns", () => {
  // The lesson thread draws a stored turn's question only if the mapper keeps it,
  // and must keep the server's closed state so an old card cannot answer again.
  it("keeps the question and the closed state a stored lesson turn carries", () => {
    const [closed, open] = toStoredTurns({
      conversation_id: "thread-1",
      turns: [
        {
          task_id: "t1",
          anchor_block_id: null,
          message: "",
          reply: "",
          remembered: [],
          turn: "chat",
          created_at: "2026-11-06T09:00:00Z",
          ask_user: { question: "Which level?", options: ["Beginner"], closed: true },
        },
        {
          task_id: "t2",
          anchor_block_id: null,
          message: "",
          reply: "",
          remembered: [],
          turn: "chat",
          created_at: "2026-11-06T09:01:00Z",
          ask_user: { question: "What should it cover?", options: [], closed: false },
        },
      ],
    });

    expect(closed.question).toEqual({ text: "Which level?", options: ["Beginner"] });
    expect(closed.answered).toBe(true);
    expect(open.question).toEqual({ text: "What should it cover?", options: [] });
    expect(open.answered).toBe(false);
  });

  it("leaves a turn without a question unchanged", () => {
    const [turn] = toStoredTurns({
      conversation_id: "thread-1",
      turns: [
        {
          task_id: "t1",
          anchor_block_id: null,
          message: "Why?",
          reply: "Because.",
          remembered: [],
          turn: "chat",
          created_at: "2026-11-06T09:00:00Z",
        },
      ],
    });

    expect(turn).not.toHaveProperty("question");
    expect(turn).not.toHaveProperty("answered");
  });
});

describe("newConversationId", () => {
  it("returns a fresh UUID for each new thread", () => {
    const first = newConversationId();
    const second = newConversationId();

    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).not.toBe(first);
  });
});
