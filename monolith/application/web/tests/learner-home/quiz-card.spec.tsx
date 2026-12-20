import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { QuizAnswer, QuizCard as QuizCardData } from "@/contracts/generated/quiz-card";
import { useLearnerChat } from "@/features/learner-home/useLearnerChat";
import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";
import { QuizCard } from "@/shared/chat/QuizCard";
import type { ChatQuiz, QuizResult } from "@/shared/chat/quiz";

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
  type: "quiz",
  quiz_id: "q1",
  title: "Photosynthesis check",
  lesson_ref: { enrollment_id: "enr-1", lesson_id: "lesson-1" },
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

/** The grade as the `quiz_result` event carries it. */
const RESULT: QuizResult = {
  type: "quiz_result",
  quiz_id: "q1",
  title: "Photosynthesis check",
  results: [
    {
      question_id: "qa",
      verdict: "correct",
      feedback: "Plants take in carbon dioxide.",
      recorded: true,
      pointer: { lesson_id: "lesson-1", block_id: "b1", quote: "Plants absorb carbon dioxide." },
    },
    {
      question_id: "qb",
      verdict: "partial",
      feedback: "Sunlight is right, but say where it is captured.",
      recorded: false,
      pointer: { lesson_id: "lesson-1", block_id: "b2", quote: "Chlorophyll captures sunlight." },
    },
  ],
  summary: { total: 2, correct: 1, partial: 1, incorrect: 0, score: 0.75 },
};

/** The hook reads events as untyped payloads; the typed fixtures are passed through as those. */
function payload(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

function quizOf(overrides: Partial<ChatQuiz> = {}): ChatQuiz {
  return { card: CARD, ...overrides };
}

afterEach(cleanup);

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

  it("shows each verdict, its feedback, a lesson link for its pointer, and the score", () => {
    render(<QuizCard quiz={quizOf({ answers: [], result: RESULT })} running={false} onSubmit={vi.fn()} />);
    expect(screen.getByText("Correct")).toBeTruthy();
    expect(screen.getByText("Partly correct")).toBeTruthy();
    expect(screen.getByText("Plants take in carbon dioxide.")).toBeTruthy();
    expect(screen.getByText("Plants absorb carbon dioxide.")).toBeTruthy();
    expect(screen.getByText("Score: 1 of 2 correct")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();

    // Each verdict links to the lesson block it came from, under the card's own enrollment.
    const links = screen.getAllByRole("link", { name: "Review in the lesson" });
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute("href")).toBe("/learn/courses/enr-1/lessons/lesson-1");
  });

  it("renders model text as plain text, never as markup", () => {
    const hostile = "<img src=x onerror=alert(1)><b>bold</b>";
    render(
      <QuizCard
        quiz={quizOf({
          answers: [],
          result: {
            ...RESULT,
            results: [
              {
                question_id: "qa",
                verdict: "incorrect",
                feedback: hostile,
                recorded: false,
                pointer: { lesson_id: "lesson-1", block_id: "b1", quote: "" },
              },
            ],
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

  it("unlocks a failed submit, keeps the answers editable and offers Try again", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<QuizCard quiz={quizOf({ failed: true })} running={false} onSubmit={onSubmit} />);

    expect(screen.getByRole("alert").textContent).toBe("We could not check these answers.");
    expect(screen.queryByRole("status")).toBeNull();
    const textbox = screen.getByRole("textbox", { name: "Where does the energy come from?" });
    expect(screen.getByRole("radio", { name: "Oxygen" })).not.toBeDisabled();
    expect(textbox).not.toBeDisabled();

    await user.click(screen.getByRole("radio", { name: "Oxygen" }));
    await user.type(textbox, "sunlight");
    const retry = screen.getByRole("button", { name: "Try again" });
    expect(retry).not.toBeDisabled();
    await user.click(retry);

    expect(onSubmit).toHaveBeenCalledWith(
      "q1",
      [
        { question_id: "qa", choice_id: "o1" },
        { question_id: "qb", text: "sunlight" },
      ],
      "1. Oxygen\n2. sunlight",
    );
  });

  it("names its section by the quiz title", () => {
    render(<QuizCard quiz={quizOf()} running={false} onSubmit={vi.fn()} />);
    const section = screen.getByRole("region", { name: "Photosynthesis check" });
    expect(within(section).getAllByRole("radio")).toHaveLength(2);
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

  it("attaches the quiz card to the agent turn and never carries an answer key", async () => {
    turn([
      { seq: 1, type: "content", payload: { text: "Here is a check." } },
      { seq: 2, type: "quiz", payload: payload({ ...CARD, answer_key: "o2" }) },
    ]);
    const { result } = renderHook(() => useLearnerChat({ enrollmentId: "enr-1", taskType: "home_chat" }));
    await act(async () => {
      await result.current.send("Quiz me");
    });
    const agent = result.current.messages.find(message => message.role === "ai");
    expect(agent?.content).toBe("Here is a check.");
    expect(agent?.quiz?.card.quiz_id).toBe("q1");
    expect(agent?.quiz?.card.lesson_ref.enrollment_id).toBe("enr-1");
    expect(JSON.stringify(agent?.quiz)).not.toContain("answer_key");
  });

  it("sends the structured turn with a plain-text fallback, then attaches the grade", async () => {
    turn([{ seq: 1, type: "quiz", payload: payload(CARD) }]);
    const { result } = renderHook(() => useLearnerChat({ enrollmentId: "enr-1", taskType: "home_chat" }));
    await act(async () => {
      await result.current.send("Quiz me");
    });

    // The second turn answers the card; its events carry the grade.
    turn([{ seq: 1, type: "quiz_result", payload: payload(RESULT) }], "t2");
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
    const body = (posts.at(-1)?.[1] as { body: { inputs: Record<string, unknown> } }).body;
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
      const quiz = result.current.messages.find(message => message.quiz)?.quiz;
      expect(quiz?.answers).toHaveLength(2);
      expect(quiz?.result?.summary).toEqual({ total: 2, correct: 1, partial: 1, incorrect: 0, score: 0.75 });
      expect(quiz?.failed).toBeFalsy();
    });
  });

  it("marks a submitted quiz failed when its turn ends with no grade", async () => {
    turn([{ seq: 1, type: "quiz", payload: payload(CARD) }]);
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

  it("drops a grade that fails the contract, so the card never shows an unverified verdict", async () => {
    turn([{ seq: 1, type: "quiz", payload: payload(CARD) }]);
    const { result } = renderHook(() => useLearnerChat({ enrollmentId: "enr-1", taskType: "home_chat" }));
    await act(async () => {
      await result.current.send("Quiz me");
    });

    const broken = { ...RESULT, results: [{ ...RESULT.results[0], verdict: "maybe" }] };
    turn([{ seq: 1, type: "quiz_result", payload: payload(broken) }], "t2");
    await act(async () => {
      result.current.submitQuiz("q1", [{ question_id: "qa", choice_id: "o2" }, { question_id: "qb", text: "x" }], "1. Carbon dioxide\n2. x");
    });

    await waitFor(() => {
      const quiz = result.current.messages.find(message => message.quiz)?.quiz;
      expect(quiz?.result).toBeUndefined();
      expect(quiz?.failed).toBe(true);
    });
  });

  it("rolls back a rejected submit in the quiz turn state, then clears the failure on retry", async () => {
    turn([{ seq: 1, type: "quiz", payload: payload(CARD) }]);
    const { result } = renderHook(() => useLearnerChat({ enrollmentId: "enr-1", taskType: "home_chat" }));
    await act(async () => {
      await result.current.send("Quiz me");
    });

    fetchMock.mockImplementation((async (path: string, request?: PlatformFetchOptions) => {
      if (request?.method === "POST") {
        throw new PlatformApiError(422, {
          code: "validation_error",
          message: "Validation error",
          details: {},
          request_id: "r1",
        });
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
    await act(async () => {
      result.current.submitQuiz(
        "q1",
        [
          { question_id: "qa", choice_id: "o1" },
          { question_id: "qb", text: "x" },
        ],
        "1. Oxygen\n2. x",
      );
    });

    await waitFor(() => {
      expect(result.current.quizzes.failed.q1).toBe(true);
      expect(result.current.quizzes.submitted.q1).toBeUndefined();
      const quiz = result.current.messages.find(message => message.quiz)?.quiz;
      expect(quiz?.failed).toBe(true);
      expect(quiz?.answers).toBeUndefined();
      expect(result.current.busy).toBe(false);
      expect(result.current.error).toBe("The tutor could not answer. Please retry.");
    });

    const retried: QuizAnswer[] = [
      { question_id: "qa", choice_id: "o2" },
      { question_id: "qb", text: "sunlight" },
    ];
    turn([{ seq: 1, type: "quiz_result", payload: payload(RESULT) }], "t2");
    await act(async () => {
      result.current.submitQuiz("q1", retried, "1. Carbon dioxide\n2. sunlight");
    });
    expect(result.current.quizzes.failed.q1).toBeUndefined();
    expect(result.current.quizzes.submitted.q1).toEqual(retried);

    await waitFor(() => {
      const quiz = result.current.messages.find(message => message.quiz)?.quiz;
      expect(quiz?.failed).toBeFalsy();
      expect(quiz?.answers).toEqual(retried);
      expect(quiz?.result?.summary).toEqual({ total: 2, correct: 1, partial: 1, incorrect: 0, score: 0.75 });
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

/** A tiny chat surface that draws the quiz cards the hook holds. */
function QuizChatHarness() {
  const chat = useLearnerChat({ enrollmentId: "enr-1", taskType: "home_chat" });
  return (
    <div>
      <button type="button" onClick={() => void chat.send("Quiz me")}>
        Start quiz
      </button>
      {chat.messages.map(message =>
        message.quiz ? (
          <QuizCard
            key={message.key}
            quiz={message.quiz}
            running={chat.busy}
            onSubmit={chat.submitQuiz}
          />
        ) : null,
      )}
    </div>
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("a quiz card after a rejected answer submit", () => {
  const failures: [string, () => Error][] = [
    [
      "a 422 PlatformApiError",
      () =>
        new PlatformApiError(422, {
          code: "validation_error",
          message: "Validation error",
          details: {},
          request_id: "req-422",
        }),
    ],
    ["a network rejection", () => new TypeError("Failed to fetch")],
  ];

  it.each(failures)(
    "leaves Checking on %s, keeps the answer editable and accepts the resubmit",
    async (_label, failure) => {
      const submitPosts: { inputs: Record<string, unknown> }[] = [];
      const retryPost = deferred<{ id: string }>();
      fetchMock.mockImplementation((async (path: string, request?: PlatformFetchOptions) => {
        if (request?.method === "POST") {
          const body = request.body as { inputs: Record<string, unknown> };
          if (!body.inputs.user_turn) return { id: "t1" };
          submitPosts.push(body);
          if (submitPosts.length === 1) throw failure();
          return retryPost.promise;
        }
        if (path.includes("/events")) {
          const events = path.includes("t2")
            ? [{ seq: 1, type: "quiz_result", payload: payload(RESULT) }]
            : [{ seq: 1, type: "quiz", payload: payload(CARD) }];
          return { events, next_seq: 1, done: true };
        }
        throw new Error(`unexpected request ${path}`);
      }) as unknown as typeof platformFetch);

      render(<QuizChatHarness />);
      fireEvent.click(screen.getByRole("button", { name: "Start quiz" }));
      const card = await screen.findByRole("region", { name: "Photosynthesis check" });

      const user = userEvent.setup();
      await user.click(within(card).getByRole("radio", { name: "Carbon dioxide" }));
      await user.type(
        within(card).getByRole("textbox", { name: "Where does the energy come from?" }),
        "sunlight",
      );
      await user.click(within(card).getByRole("button", { name: "Submit" }));

      await waitFor(() =>
        expect(within(card).getByRole("alert").textContent).toBe("We could not check these answers."),
      );
      expect(within(card).queryByRole("status")).toBeNull();
      expect(within(card).getByRole("radio", { name: "Carbon dioxide" })).toHaveProperty("checked", true);
      expect(within(card).getByRole("radio", { name: "Carbon dioxide" })).not.toBeDisabled();
      const answer = within(card).getByRole("textbox", { name: "Where does the energy come from?" });
      expect(answer).not.toBeDisabled();
      expect(answer).toHaveProperty("value", "sunlight");

      await user.click(within(card).getByRole("radio", { name: "Oxygen" }));
      await user.clear(answer);
      await user.type(answer, "sunlight energy");
      await user.click(within(card).getByRole("button", { name: "Try again" }));

      await waitFor(() =>
        expect(within(card).getByRole("status").textContent).toBe("Checking..."),
      );
      expect(within(card).queryByRole("alert")).toBeNull();
      expect(submitPosts.at(-1)?.inputs.user_turn).toEqual({
        type: "quiz_answers",
        quiz_id: "q1",
        answers: [
          { question_id: "qa", choice_id: "o1" },
          { question_id: "qb", text: "sunlight energy" },
        ],
      });

      await act(async () => {
        retryPost.resolve({ id: "t2" });
      });
      expect(await within(card).findByText("Score: 1 of 2 correct")).toBeTruthy();
      expect(within(card).queryByRole("alert")).toBeNull();
      expect(within(card).queryByRole("status")).toBeNull();
    },
  );
});
