import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useLearnerChat } from "@/features/learner-home/useLearnerChat";
import { platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";
import { QuizCard } from "@/shared/chat/QuizCard";
import { readQuizCard, readQuizResult } from "@/shared/chat/quiz";
import type { ChatQuiz, QuizAnswer, QuizCard as QuizCardData, QuizResult } from "@/shared/chat/quiz";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values[name])) : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, platformFetch: vi.fn() };
});

const fetchMock = vi.mocked(platformFetch);

/** The card as the `quiz` event carries it: no answer keys anywhere. */
const CARD: QuizCardData = {
  quiz_id: "q1",
  title: "Photosynthesis check",
  lesson_ref: { lesson_id: "lesson-1" },
  questions: [
    {
      id: "qa",
      kind: "choice",
      prompt: "Which gas do plants take in?",
      options: [
        { id: "o1", text: "Oxygen" },
        { id: "o2", text: "Carbon dioxide" },
      ],
      source_block_id: "b1",
    },
    { id: "qb", kind: "short", prompt: "Where does the energy come from?", source_block_id: "b2" },
  ],
};

const RESULT: QuizResult = {
  quiz_id: "q1",
  verdicts: [
    {
      question_id: "qa",
      verdict: "correct",
      feedback: "Plants take in carbon dioxide.",
      pointer: { lesson_id: "lesson-1", block_id: "b1", quote: "Plants absorb carbon dioxide." },
    },
    {
      question_id: "qb",
      verdict: "partial",
      feedback: "Sunlight is right, but say where it is captured.",
      pointer: null,
    },
  ],
  summary: { correct: 1, total: 2 },
};

function quizOf(overrides: Partial<ChatQuiz> = {}): ChatQuiz {
  return { card: CARD, enrollmentId: "enr-1", ...overrides };
}

afterEach(cleanup);

describe("quiz wire reading", () => {
  it("reads a card and drops answer keys and unknown fields", () => {
    const card = readQuizCard({
      ...CARD,
      answer_key: "o2",
      questions: [
        ...CARD.questions,
        { id: "bad", kind: "choice", prompt: "No options" },
        { id: "", kind: "short", prompt: "No id" },
      ],
    });
    expect(card).not.toBeNull();
    expect(card?.questions.map(question => question.id)).toEqual(["qa", "qb"]);
    expect(JSON.stringify(card)).not.toContain("answer_key");
  });

  it("refuses a card with no usable question", () => {
    expect(readQuizCard({ quiz_id: "q1", questions: [] })).toBeNull();
    expect(readQuizCard({ questions: CARD.questions })).toBeNull();
  });

  it("reads verdicts and drops an unknown label", () => {
    const result = readQuizResult({
      quiz_id: "q1",
      verdicts: [
        { question_id: "qa", verdict: "correct", feedback: "ok" },
        { question_id: "qb", verdict: "maybe", feedback: "?" },
      ],
      summary: { correct: 1, total: 2 },
    });
    expect(result?.verdicts.map(verdict => verdict.question_id)).toEqual(["qa"]);
    expect(result?.summary).toEqual({ correct: 1, total: 2 });
  });
});

describe("QuizCard", () => {
  it("renders numbered questions, radios for choice and a textarea for short", () => {
    render(<QuizCard quiz={quizOf()} running={false} onSubmit={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Photosynthesis check" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "1. Which gas do plants take in?" })).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByRole("textbox", { name: "Where does the energy come from?" })).toBeTruthy();
  });

  it("keeps Submit off until every question is answered", async () => {
    const user = userEvent.setup();
    render(<QuizCard quiz={quizOf()} running={false} onSubmit={vi.fn()} />);
    const submit = screen.getByRole("button", { name: "Submit" });
    expect(submit).toHaveProperty("disabled", true);

    await user.click(screen.getByRole("radio", { name: "Carbon dioxide" }));
    expect(submit).toHaveProperty("disabled", true);

    await user.type(screen.getByRole("textbox", { name: "Where does the energy come from?" }), "  sunlight ");
    expect(submit).toHaveProperty("disabled", false);
  });

  it("keeps Submit off while a turn is running even when complete", async () => {
    const user = userEvent.setup();
    render(<QuizCard quiz={quizOf()} running onSubmit={vi.fn()} />);
    await user.click(screen.getByRole("radio", { name: "Oxygen" }));
    await user.type(screen.getByRole("textbox"), "sunlight");
    expect(screen.getByRole("button", { name: "Submit" })).toHaveProperty("disabled", true);
  });

  it("selects by keyboard: arrow keys move through the radio group", async () => {
    const user = userEvent.setup();
    render(<QuizCard quiz={quizOf()} running={false} onSubmit={vi.fn()} />);
    await user.tab();
    expect(screen.getByRole("radio", { name: "Oxygen" })).toBe(document.activeElement);
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("radio", { name: "Carbon dioxide" })).toHaveProperty("checked", true);
  });

  it("submits typed answers with a plain-text summary, then locks the card into checking", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { rerender } = render(<QuizCard quiz={quizOf()} running={false} onSubmit={onSubmit} />);
    await user.click(screen.getByRole("radio", { name: "Carbon dioxide" }));
    await user.type(screen.getByRole("textbox"), "  sunlight  ");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    const answers: QuizAnswer[] = [
      { question_id: "qa", choice_id: "o2" },
      { question_id: "qb", text: "sunlight" },
    ];
    expect(onSubmit).toHaveBeenCalledWith("q1", answers, "1. Carbon dioxide\n2. sunlight");

    // The hook records the submitted answers on the card: it locks at once.
    rerender(<QuizCard quiz={quizOf({ answers })} running={false} onSubmit={onSubmit} />);
    expect(screen.getByRole("radio", { name: "Oxygen" })).toBeDisabled();
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Submit" })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Checking...");
  });

  it("shows each verdict, its feedback, a lesson link and the score", () => {
    render(<QuizCard quiz={quizOf({ answers: [], result: RESULT })} running={false} onSubmit={vi.fn()} />);
    expect(screen.getByText("Correct")).toBeTruthy();
    expect(screen.getByText("Partly correct")).toBeTruthy();
    expect(screen.getByText("Plants take in carbon dioxide.")).toBeTruthy();
    expect(screen.getByText("Plants absorb carbon dioxide.")).toBeTruthy();
    expect(screen.getByText("Score: 1 of 2 correct")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();

    const link = screen.getByRole("link", { name: "Review in the lesson" });
    expect(link.getAttribute("href")).toBe("/learn/courses/enr-1/lessons/lesson-1");
    // Only the question with a pointer gets a link.
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("renders model text as plain text, never as markup", () => {
    const hostile = "<img src=x onerror=alert(1)><b>bold</b>";
    render(
      <QuizCard
        quiz={quizOf({
          answers: [],
          result: {
            ...RESULT,
            verdicts: [{ question_id: "qa", verdict: "incorrect", feedback: hostile, pointer: null }],
          },
        })}
        running={false}
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByText(hostile)).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("b")).toBeNull();
  });

  it("says so when the submitted answers could not be checked", () => {
    render(<QuizCard quiz={quizOf({ answers: [], failed: true })} running={false} onSubmit={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toBe("We could not check these answers.");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("useLearnerChat quiz turns", () => {
  /** A turn whose events are the given list, with the job reported done. */
  function turn(events: { seq: number; type: string; payload: Record<string, unknown> }[], taskId = "t1") {
    fetchMock.mockImplementation((async (path: string, request?: PlatformFetchOptions) => {
      if (request?.method === "POST") return { id: taskId };
      if (path.includes("/events")) {
        return { events, next_seq: events.length, done: true };
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
  }

  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("attaches the quiz card to the agent turn and never sends answers as a card", async () => {
    turn([
      { seq: 1, type: "content", payload: { text: "Here is a check." } },
      { seq: 2, type: "quiz", payload: { ...CARD, answer_key: "o2" } },
    ]);
    const { result } = renderHook(() => useLearnerChat({ enrollmentId: "enr-1", taskType: "home_chat" }));
    await act(async () => {
      await result.current.send("Quiz me");
    });
    const agent = result.current.messages.find(message => message.role === "ai");
    expect(agent?.content).toBe("Here is a check.");
    expect(agent?.quiz?.card.quiz_id).toBe("q1");
    expect(agent?.quiz?.enrollmentId).toBe("enr-1");
    expect(JSON.stringify(agent?.quiz)).not.toContain("answer_key");
  });

  it("sends the structured turn with a plain-text fallback, then attaches the verdicts", async () => {
    turn([{ seq: 1, type: "quiz", payload: CARD as unknown as Record<string, unknown> }]);
    const { result } = renderHook(() => useLearnerChat({ enrollmentId: "enr-1", taskType: "home_chat" }));
    await act(async () => {
      await result.current.send("Quiz me");
    });

    // The second turn answers the card; its events carry the verdicts.
    turn([{ seq: 1, type: "quiz_result", payload: RESULT as unknown as Record<string, unknown> }], "t2");
    await act(async () => {
      result.current.submitQuiz(
        "q1",
        [
          { question_id: "qa", choice_id: "o2" },
          { question_id: "qb", text: "sunlight" },
        ],
        "1. Carbon dioxide\n2. sunlight",
      );
    });

    const posts = fetchMock.mock.calls.filter(([, request]) => request?.method === "POST" && request.body);
    const post = posts.at(-1);
    const body = (post?.[1] as { body: { inputs: Record<string, unknown> } }).body;
    expect(body.inputs.message).toBe("1. Carbon dioxide\n2. sunlight");
    expect(body.inputs.user_turn).toEqual({
      type: "quiz_answers",
      quiz_id: "q1",
      answers: [
        { question_id: "qa", choice_id: "o2" },
        { question_id: "qb", text: "sunlight" },
      ],
    });

    await waitFor(() => {
      const card = result.current.messages.find(message => message.quiz)?.quiz;
      expect(card?.answers).toHaveLength(2);
      expect(card?.result?.summary).toEqual({ correct: 1, total: 2 });
      expect(card?.failed).toBeFalsy();
    });
  });

  it("marks a submitted quiz failed when its turn ends with no verdict", async () => {
    turn([{ seq: 1, type: "quiz", payload: CARD as unknown as Record<string, unknown> }]);
    const { result } = renderHook(() => useLearnerChat({ enrollmentId: "enr-1", taskType: "home_chat" }));
    await act(async () => {
      await result.current.send("Quiz me");
    });

    turn([{ seq: 1, type: "content", payload: { text: "Thanks." } }], "t2");
    await act(async () => {
      result.current.submitQuiz("q1", [{ question_id: "qa", choice_id: "o1" }, { question_id: "qb", text: "x" }], "1. Oxygen\n2. x");
    });

    await waitFor(() => {
      expect(result.current.messages.find(message => message.quiz)?.quiz?.failed).toBe(true);
    });
  });

  it("keeps a plain-text agent answer rendering with no card", async () => {
    turn([{ seq: 1, type: "content", payload: { text: "Plain answer." } }]);
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));
    await act(async () => {
      await result.current.send("Hello");
    });
    const agent = result.current.messages.find(message => message.role === "ai");
    expect(agent?.content).toBe("Plain answer.");
    expect(agent?.quiz).toBeUndefined();
  });
});

describe("QuizCard layout hooks", () => {
  it("names its section by the quiz title", () => {
    render(<QuizCard quiz={quizOf()} running={false} onSubmit={vi.fn()} />);
    const section = screen.getByRole("region", { name: "Photosynthesis check" });
    expect(within(section).getAllByRole("radio")).toHaveLength(2);
  });
});
