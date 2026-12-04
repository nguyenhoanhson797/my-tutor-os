import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { QuizCard as QuizCardData, QuizResult } from "@/contracts/generated/quiz-card";
import { platformFetch } from "@/shared/api/platform";
import { resetStoredActivityCache } from "@/shared/chat/storedActivity";
import { LessonSessionProvider } from "@/features/player/useLessonSession";
import { TutorDock } from "@/features/player/TutorDock";
import { LessonExperience } from "@/features/tutor/LessonExperience";

import { blocks, createBackend, release, type BackendOptions, type Init, type StoredTurnView } from "./fixtures";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, platformFetch: vi.fn() };
});

/** The card as the `quiz` event carries it: no answer keys anywhere. */
const CARD: QuizCardData = {
  type: "quiz",
  quiz_id: "quiz-1",
  title: "Quick check: Angles",
  lesson_ref: { enrollment_id: "e1", lesson_id: "l1" },
  questions: [
    {
      id: "qa",
      kind: "choice",
      prompt: "Which pair is complementary?",
      options: [
        { id: "o1", text: "45 and 45" },
        { id: "o2", text: "60 and 120" },
      ],
      source_block_id: "r1",
    },
    { id: "qb", kind: "short", prompt: "What do supplementary angles add to?", source_block_id: "r1" },
  ],
};

/** The grade as a later turn's `quiz_result` event carries it. */
const RESULT: QuizResult = {
  type: "quiz_result",
  quiz_id: "quiz-1",
  title: "Quick check: Angles",
  results: [
    {
      question_id: "qa",
      verdict: "correct",
      feedback: "Complementary pairs total 90.",
      recorded: true,
      pointer: { lesson_id: "l1", block_id: "r1", quote: "Two angles add to 90 degrees." },
    },
    {
      question_id: "qb",
      verdict: "partial",
      feedback: "Right idea, but say the number.",
      recorded: false,
      pointer: { lesson_id: "l1", block_id: "r1", quote: "Angles on a line total 180." },
    },
  ],
  summary: { total: 2, correct: 1, partial: 1, incorrect: 0, score: 0.75 },
};

const turn = (overrides: Partial<StoredTurnView> = {}): StoredTurnView => ({
  task_id: "task7",
  anchor_block_id: "r1",
  message: "Quiz me on this.",
  reply: "Here is a quick check.",
  remembered: [],
  turn: "chat",
  created_at: "2026-12-04T09:00:00Z",
  ...overrides,
});

function mount(options: BackendOptions) {
  const backend = createBackend(options);
  vi.mocked(platformFetch).mockImplementation(
    async (path: string, init?: Init) => backend.respond(path, init) as never,
  );
  render(<LessonExperience enrollmentId="e1" lessonId="l1" initialMode="tutor" />);
  return backend;
}
const thread = () => screen.getByRole("log");

/**
 * Lets the session's own reads (enrollment, release, reader, notes, agent status) settle.
 * They resolve a few microtasks after mount, and a test that fires events before then makes
 * React report the late update as one made outside act.
 */
async function settle() {
  await act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
  });
}

/** The lesson, its release and the agent status the dock reads before the first turn. */
function dockBase(path: string): unknown {
  const base = path.split("?")[0];
  if (base === "/enrollments/e1") {
    return {
      id: "e1",
      release_id: "rel1",
      course_id: "c1",
      learner_id: "u1",
      status: "active",
      resume_lesson_id: "l1",
      completed_lesson_ids: [],
      progress_percent: 40,
    };
  }
  if (base === "/releases/rel1") return release(blocks);
  if (base === "/enrollments/e1/lessons/l1") {
    return {
      enrollment_id: "e1",
      release_id: "rel1",
      lesson: { id: "l1", title: "Angles", position: 1, blocks },
      asset_refs: [],
      progress: { completed_block_ids: [], resume_block_id: null, practice_state: {} },
      assessment_policy: { max_attempts: 2, feedback: "immediate" },
    };
  }
  if (base === "/enrollments/e1/attempts") return { items: [], next_cursor: null };
  if (base === "/agent/status") return { available: true, reason: null, model: "test-model" };
  return {};
}

/** The read dock, mounted on its own, with the events its next turn will carry. */
function renderDock(events: unknown[]) {
  const posts: { inputs: Record<string, unknown> }[] = [];
  vi.mocked(platformFetch).mockImplementation((async (
    path: string,
    init?: Init,
  ) => {
    const base = path.split("?")[0];
    if (base === "/agent/tasks" && init?.method === "POST") {
      posts.push(init.body as { inputs: Record<string, unknown> });
      return { id: "dock-task" };
    }
    if (base === "/agent/tasks/dock-task/events") {
      return { events, next_seq: events.length, done: true };
    }
    return dockBase(path);
  }) as never);
  render(
    <LessonSessionProvider enrollmentId="e1" lessonId="l1">
      <TutorDock />
    </LessonSessionProvider>,
  );
  return posts;
}

beforeEach(() => {
  resetStoredActivityCache();
});

afterEach(async () => {
  // The session's own reads resettle state after a test's last assertion; flushing them here
  // keeps React from reporting an update made outside act as a test failure.
  await act(async () => {
    await Promise.resolve();
  });
  cleanup();
  resetStoredActivityCache();
  window.history.replaceState(null, "", "/");
});

describe("a quiz card on a stored lesson turn", () => {
  it("draws one card from the turn's own event log", async () => {
    mount({
      lead: "only_when_asked",
      completed: ["h1", "r1"],
      turns: [turn()],
      taskEvents: taskId =>
        taskId === "task7"
          ? [
              { seq: 1, type: "content", payload: { text: "Here is a quick check." } },
              { seq: 2, type: "quiz", payload: { ...CARD } },
            ]
          : undefined,
    });

    expect(await screen.findByText("Here is a quick check.")).toBeInTheDocument();
    const card = await within(thread()).findByRole("region", { name: "Quick check: Angles" });
    expect(within(card).getAllByRole("radio")).toHaveLength(2);
    expect(
      within(card).getByRole("textbox", { name: "What do supplementary angles add to?" }),
    ).toBeInTheDocument();
    // One card, not one per render of the turn.
    expect(within(thread()).getAllByRole("region", { name: "Quick check: Angles" })).toHaveLength(1);
    // A card the learner has not submitted offers its Submit and carries no answer key.
    expect(within(card).getByRole("button", { name: "Submit" })).toBeInTheDocument();
    expect(within(thread()).queryByText(/answer_key/)).not.toBeInTheDocument();
  });

  it("draws no card on a turn whose log has no quiz event", async () => {
    mount({
      lead: "only_when_asked",
      completed: ["h1", "r1"],
      turns: [turn({ task_id: "task8", reply: "Only an answer was stored." })],
      taskEvents: () => [{ seq: 1, type: "content", payload: { text: "Only an answer was stored." } }],
    });

    expect(await screen.findByText("Only an answer was stored.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit" })).not.toBeInTheDocument();
    expect(screen.queryByText("Quick check: Angles")).not.toBeInTheDocument();
  });

  it("maps the verdicts, feedback and score from the grading turn's log", async () => {
    mount({
      lead: "only_when_asked",
      completed: ["h1", "r1"],
      turns: [
        turn(),
        turn({
          task_id: "task9",
          message: "1. 45 and 45\n2. 180",
          reply: "Checked.",
          created_at: "2026-12-04T09:05:00Z",
        }),
      ],
      taskEvents: taskId => {
        if (taskId === "task7") {
          return [
            { seq: 1, type: "content", payload: { text: "Here is a quick check." } },
            { seq: 2, type: "quiz", payload: { ...CARD } },
          ];
        }
        if (taskId === "task9") {
          return [
            { seq: 1, type: "content", payload: { text: "Checked." } },
            { seq: 2, type: "quiz_result", payload: { ...RESULT } },
          ];
        }
        return undefined;
      },
    });

    const card = await within(thread()).findByRole("region", { name: "Quick check: Angles" });
    // The verdicts land on the card the earlier turn presented, from the later turn's log.
    expect(await within(card).findByText("Correct")).toBeInTheDocument();
    expect(within(card).getByText("Partly correct")).toBeInTheDocument();
    expect(within(card).getByText("Complementary pairs total 90.")).toBeInTheDocument();
    expect(within(card).getByText("Right idea, but say the number.")).toBeInTheDocument();
    expect(within(card).getByText("Score: 1 of 2 correct")).toBeInTheDocument();
    const links = within(card).getAllByRole("link", { name: "Review in the lesson" });
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute("href", "/learn/courses/e1/lessons/l1");
  });

  it("closes a card a later turn followed, so a reload cannot answer it again", async () => {
    mount({
      lead: "only_when_asked",
      completed: ["h1", "r1"],
      turns: [
        turn(),
        turn({
          task_id: "task9",
          message: "1. 45 and 45\n2. 180",
          reply: "Checked.",
          created_at: "2026-12-04T09:05:00Z",
        }),
      ],
      taskEvents: taskId =>
        taskId === "task7"
          ? [
              { seq: 1, type: "content", payload: { text: "Here is a quick check." } },
              { seq: 2, type: "quiz", payload: { ...CARD } },
            ]
          : [{ seq: 1, type: "content", payload: { text: "Checked." } }],
    });

    const card = await within(thread()).findByRole("region", { name: "Quick check: Angles" });
    // The choice and the text answer are both refused, and no Submit is offered.
    for (const radio of within(card).getAllByRole("radio")) expect(radio).toBeDisabled();
    expect(
      within(card).getByRole("textbox", { name: "What do supplementary angles add to?" }),
    ).toBeDisabled();
    expect(within(card).queryByRole("button", { name: "Submit" })).not.toBeInTheDocument();
  });
});

describe("a quiz card on the live guided turn", () => {
  it("draws the card the running turn presents, keeps it once the turn is stored, and submits", async () => {
    const backend = mount({
      lead: "only_when_asked",
      completed: ["h1"],
      // The turn that will present the quiz is the first task the thread starts.
      taskEvents: taskId =>
        taskId === "task1"
          ? [
              { seq: 1, type: "content", payload: { text: "Here is a quick check." } },
              { seq: 2, type: "quiz", payload: { ...CARD } },
            ]
          : [{ seq: 1, type: "content", payload: { text: "Tutor reply." } }],
    });
    await screen.findByRole("log");
    await screen.findByText("Today: Angles");
    // The session's reads land after the first paint; settle them before the send.
    await settle();

    fireEvent.change(screen.getByRole("textbox", { name: "Ask the AI Companion about this lesson…" }), {
      target: { value: "Quiz me" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    const live = await within(thread()).findByRole("region", { name: "Quick check: Angles" });
    expect(within(live).getAllByRole("radio")).toHaveLength(2);

    // The turn is stored and the thread re-read, which clears the live message: the card is
    // redrawn from the stored log, once, and as the newest turn's card it is still answerable.
    await waitFor(() => expect(backend.state.turns).toHaveLength(1));
    await waitFor(() =>
      expect(within(thread()).getAllByRole("region", { name: "Quick check: Angles" })).toHaveLength(1),
    );
    const stored = within(thread()).getByRole("region", { name: "Quick check: Angles" });

    fireEvent.click(within(stored).getByRole("radio", { name: "45 and 45" }));
    fireEvent.change(within(stored).getByRole("textbox"), { target: { value: "180" } });
    fireEvent.click(within(stored).getByRole("button", { name: "Submit" }));
    await settle();

    // The submit is the next turn: the structured answers ride in inputs.user_turn.
    await waitFor(() => expect(backend.callsTo("/agent/tasks", "POST")).toHaveLength(2));
    const inputs = backend.taskInputs(1) as { message: string; user_turn?: unknown };
    expect(inputs.user_turn).toEqual({
      type: "quiz_answers",
      quiz_id: "quiz-1",
      answers: [
        { question_id: "qa", choice_id: "o1" },
        { question_id: "qb", text: "180" },
      ],
    });
    expect(inputs.message).toBe("1. 45 and 45\n2. 180");
  });
});

describe("a quiz card in the read dock", () => {
  async function askTutor(message: string) {
    await screen.findByText("§1");
    // The dock's own reads (enrollment, release, agent status) resolve after the first paint;
    // let them land before the send so no late update is reported outside act.
    await settle();
    const input = screen.getByRole("textbox", { name: "Ask the AI Companion about this lesson…" });
    fireEvent.change(input, { target: { value: message } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", keyCode: 13 });
  }

  it("draws the card a live turn presents and sends its answers as the next turn", async () => {
    const posts = renderDock([{ seq: 1, type: "quiz", payload: { ...CARD } }]);

    await askTutor("Quiz me");
    const card = await screen.findByRole("region", { name: "Quick check: Angles" });
    expect(within(card).getAllByRole("radio")).toHaveLength(2);

    fireEvent.click(within(card).getByRole("radio", { name: "60 and 120" }));
    fireEvent.change(within(card).getByRole("textbox"), { target: { value: "180" } });
    fireEvent.click(within(card).getByRole("button", { name: "Submit" }));
    await settle();

    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1].inputs.user_turn).toEqual({
      type: "quiz_answers",
      quiz_id: "quiz-1",
      answers: [
        { question_id: "qa", choice_id: "o2" },
        { question_id: "qb", text: "180" },
      ],
    });
    expect(posts[1].inputs.message).toBe("1. 60 and 120\n2. 180");
  });

  it("draws no card on a turn without a quiz", async () => {
    renderDock([{ seq: 1, type: "content", payload: { text: "Because x is positive." } }]);
    await askTutor("Why?");

    expect(await screen.findByText("Because x is positive.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Quick check: Angles" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit" })).not.toBeInTheDocument();
  });
});
