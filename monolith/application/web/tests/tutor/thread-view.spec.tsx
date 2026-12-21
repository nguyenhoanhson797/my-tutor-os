import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resetLessonBootstrapCache } from "@/features/learner-home/lessonBootstrap";
import { platformFetch } from "@/shared/api/platform";
import { LessonExperience } from "@/features/tutor/LessonExperience";

import { blocks, createBackend, type BackendOptions, type Init, type StoredTurnView } from "./fixtures";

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

afterEach(() => {
  cleanup();
  // The lesson bootstrap remembers a server without the aggregate for the page load; each
  // case here starts as a fresh page load.
  resetLessonBootstrapCache();
  window.history.replaceState(null, "", "/");
});

async function open(options: BackendOptions = {}) {
  const backend = createBackend(options);
  vi.mocked(platformFetch).mockImplementation(
    async (path: string, init?: Init) => backend.respond(path, init) as never,
  );
  render(
    <LessonExperience enrollmentId="e1" lessonId={options.lessonId ?? "l1"} initialMode="tutor" />,
  );
  await screen.findByRole("log");
  return backend;
}

const chip = (name: string) => screen.findByRole("button", { name });
const click = async (name: string) => fireEvent.click(await chip(name));
/** The map repeats a block's first words, so thread content is asserted inside the log. */
const thread = () => screen.getByRole("log");
const inThread = () => within(thread());
/** The notes rail writes its own text areas, so the composer is asked for by name. */
const composer = () =>
  screen.getByRole("textbox", { name: "Ask the AI Companion about this lesson…" });

/** Start, then Next, until the first question is on screen. */
async function reachFirstQuestion() {
  await click("Start");
  await click("Next");
  await inThread().findByText("Which pair is complementary?");
}

async function answerFirstQuestion() {
  fireEvent.click(await screen.findByRole("radio", { name: "45 and 45" }));
  fireEvent.click(await screen.findByRole("button", { name: /Submit (answer|another attempt)/ }));
}

const storedTurn = (overrides: Partial<StoredTurnView> = {}): StoredTurnView => ({
  task_id: "old1",
  anchor_block_id: null,
  message: "Why does it add to 90?",
  reply: "Because the angles are complementary.",
  remembered: [],
  turn: "chat",
  created_at: "2026-11-06T09:00:00Z",
  ...overrides,
});

describe("the lesson thread", () => {
  it("opens with the lesson's counts and a Start chip, and reveals nothing yet", async () => {
    const backend = await open({ lead: "only_when_asked" });

    expect(await screen.findByText("Today: Angles")).toBeInTheDocument();
    expect(screen.getByText("Sections: 2 · Questions: 2")).toBeInTheDocument();
    expect(await chip("Start")).toBeInTheDocument();
    expect(inThread().queryByText("Two angles add to 90 degrees.")).not.toBeInTheDocument();
    expect(backend.tasks()).toHaveLength(0);
  });

  it("steps through the lesson one step at a time with one progress write each", async () => {
    const backend = await open({ lead: "only_when_asked" });

    await click("Start");
    expect(await inThread().findByText("Two angles add to 90 degrees.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Angles" })).toBeInTheDocument();
    // Stepping forward does not turn the opener into a resume line.
    expect(screen.getByText("Today: Angles")).toBeInTheDocument();
    await waitFor(() => expect(backend.progressWrites()).toHaveLength(1));

    await click("Next");
    expect(await inThread().findByText("Which pair is complementary?")).toBeInTheDocument();
    await waitFor(() => expect(backend.progressWrites()).toHaveLength(2));
    expect(inThread().queryByText("Triangles have three sides.")).not.toBeInTheDocument();
    expect(backend.tasks()).toHaveLength(0);
  });

  it("holds the chips while a step is saving and returns focus to them afterwards", async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const backend = await open({ lead: "only_when_asked", progressGate: gate });

    await click("Start");
    await inThread().findByText("Two angles add to 90 degrees.");
    expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();
    expect(backend.progressWrites()).toHaveLength(1);

    release();
    expect(await chip("Next")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("group", { name: "Next steps" })).toHaveFocus());
    expect(backend.progressWrites()).toHaveLength(1);
  });

  // The practice card owns no anchor of its own; the thread's section carries the one id.
  it("keeps exactly one anchor on a practice card so a block link still lands", async () => {
    await open({ lead: "only_when_asked" });
    await reachFirstQuestion();

    const anchors = document.querySelectorAll('[id="block-q1"]');
    expect(anchors).toHaveLength(1);
    expect(anchors[0]).toContainElement(within(anchors[0] as HTMLElement).getByText("Which pair is complementary?"));
  });

  it("answers a question in the thread through the same attempt path as the lesson", async () => {
    const backend = await open({ lead: "only_when_asked" });
    await reachFirstQuestion();

    await answerFirstQuestion();

    expect(await screen.findByText("Correct")).toBeInTheDocument();
    const post = backend.callsTo("/enrollments/e1/attempts", "POST");
    expect(post).toHaveLength(1);
    expect(post[0].init).toMatchObject({
      body: { lesson_id: "l1", block_id: "q1", response: { option_id: "a" } },
    });
    expect(backend.tasks()).toHaveLength(0);

    // The lesson page reads the same store, so the answer is already there.
    fireEvent.click(screen.getByRole("radio", { name: "Read" }));
    expect(await screen.findByRole("radio", { name: "45 and 45" })).toBeChecked();
  });

  describe("how much the tutor leads", () => {
    it("kick_off_each_lesson: Start asks the tutor to introduce the lesson once, without showing a learner message", async () => {
      const backend = await open({ lead: "kick_off_each_lesson" });

      await click("Start");

      expect(await screen.findByText("Tutor reply.")).toBeInTheDocument();
      expect(backend.tasks()).toHaveLength(1);
      expect(backend.taskInputs(0)).toMatchObject({
        message: "Please introduce this lesson.",
        enrollment_id: "e1",
        lesson_id: "l1",
        block_ids: ["r1"],
        turn: "start",
      });
      expect(backend.taskInputs(0)).not.toHaveProperty("conversation_id");
      expect(screen.queryByText("Please introduce this lesson.")).not.toBeInTheDocument();

      await click("Next");
      await inThread().findByText("Which pair is complementary?");
      expect(backend.tasks()).toHaveLength(1);
    });

    it("kick_off_each_lesson: Start makes no model call when the thread already has turns", async () => {
      const backend = await open({
        lead: "kick_off_each_lesson",
        turns: [storedTurn()],
      });

      await click("Start");
      await inThread().findByText("Two angles add to 90 degrees.");
      await waitFor(() => expect(backend.progressWrites()).toHaveLength(1));
      expect(backend.tasks()).toHaveLength(0);
    });

    it("only_when_asked: nothing starts a model call except the learner", async () => {
      const backend = await open({ lead: "only_when_asked", passes: false });

      await reachFirstQuestion();
      await answerFirstQuestion();
      expect(await screen.findByText("Not quite")).toBeInTheDocument();

      expect(screen.queryByRole("button", { name: "Explain differently" })).not.toBeInTheDocument();
      expect(backend.tasks()).toHaveLength(0);

      fireEvent.change(composer(), { target: { value: "What is complementary?" } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      expect(await screen.findByText("Tutor reply.")).toBeInTheDocument();
      expect(backend.tasks()).toHaveLength(1);
      expect(backend.taskInputs(0)).toMatchObject({
        message: "What is complementary?",
        block_ids: ["q1"],
      });
    });

    it("lead_every_section: a failed question starts one adapt turn about that question", async () => {
      const backend = await open({ lead: "lead_every_section", passes: false });
      await reachFirstQuestion();

      await answerFirstQuestion();

      expect(await screen.findByText("Tutor reply.")).toBeInTheDocument();
      expect(backend.tasks()).toHaveLength(1);
      expect(backend.taskInputs(0)).toMatchObject({
        message: "I got that question wrong. Help me understand it.",
        block_ids: ["q1"],
        turn: "adapt",
      });
      // The prompt is the flow's own, so the learner sees only the tutor's reply.
      expect(screen.queryByText("I got that question wrong. Help me understand it.")).not.toBeInTheDocument();

      // A second miss on the same question does not start another.
      await answerFirstQuestion();
      await screen.findByText("Attempt 2 · Score 0/1");
      expect(backend.tasks()).toHaveLength(1);
    });

    it("lead_every_section: a passed question starts no turn", async () => {
      const backend = await open({ lead: "lead_every_section", passes: true });
      await reachFirstQuestion();

      await answerFirstQuestion();

      expect(await screen.findByText("Correct")).toBeInTheDocument();
      expect(backend.tasks()).toHaveLength(0);
    });

    it.each(["kick_off_each_lesson", "only_when_asked"] as const)(
      "%s: a failed question starts no turn on its own",
      async lead => {
        const backend = await open({ lead, passes: false, turns: [storedTurn()] });
        await reachFirstQuestion();

        await answerFirstQuestion();

        expect(await screen.findByText("Not quite")).toBeInTheDocument();
        expect(backend.tasks()).toHaveLength(0);
      },
    );

    it("changes the level from the header and applies it to the next step", async () => {
      const backend = await open({ lead: "only_when_asked" });
      const select = await screen.findByRole("combobox", { name: "Tutor style" });

      fireEvent.change(select, { target: { value: "kick_off_each_lesson" } });
      await waitFor(() =>
        expect(backend.callsTo("/lesson-settings", "PUT")[0]?.init).toMatchObject({
          body: { lead: "kick_off_each_lesson" },
        }),
      );

      await click("Start");
      expect(await screen.findByText("Tutor reply.")).toBeInTheDocument();
      expect(backend.taskInputs(0)).toMatchObject({ turn: "start" });
    });
  });

  describe("stored turns", () => {
    it("opens a returning learner at the resume point with earlier turns beside their blocks", async () => {
      await open({
        lead: "only_when_asked",
        resumeBlockId: "q1",
        completed: ["h1", "r1"],
        turns: [
          storedTurn({
            task_id: "old1",
            anchor_block_id: "r1",
            remembered: [{ category: "preference", text: "Likes worked examples" }],
          }),
        ],
      });

      expect(await screen.findByText("Welcome back. Pick up where you left off.")).toBeInTheDocument();
      const read = inThread().getByText("Two angles add to 90 degrees.");
      const question = await inThread().findByText("Which pair is complementary?");
      const reply = inThread().getByText("Because the angles are complementary.");
      expect(inThread().getByText("Why does it add to 90?")).toBeInTheDocument();
      expect(screen.getByText("Remembered: Likes worked examples")).toBeInTheDocument();
      expect(read.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(reply.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Start" })).not.toBeInTheDocument();
      expect(await chip("Next")).toBeInTheDocument();
    });

    // The reply is assistant prose, so it renders as Markdown (bold, code, lists,
    // a safe link) with the same policy as lesson content.
    it("renders a stored turn's reply as Markdown in the thread", async () => {
      await open({
        lead: "only_when_asked",
        resumeBlockId: "q1",
        turns: [
          storedTurn({
            task_id: "md1",
            reply:
              "**Because** they are `complementary`:\n\n1. First\n2. Second\n\n- Note\n\n[Proof](https://example.com/proof)",
          }),
        ],
      });

      const strong = await inThread().findByText("Because");
      expect(strong.tagName).toBe("STRONG");
      expect(thread().querySelector("p code")?.textContent).toBe("complementary");
      expect([...thread().querySelectorAll("ol > li")].map(li => li.textContent)).toEqual([
        "First",
        "Second",
      ]);
      expect(thread().querySelectorAll("ul > li")).toHaveLength(1);
      expect(thread().querySelector('a[href="https://example.com/proof"]')?.textContent).toBe(
        "Proof",
      );
    });

    // A reloaded turn used to draw only its reply, so an ask_user card vanished;
    // the stored question must draw again and its options must still answer.
    it("draws the question a stored turn asked and sends an answer as the next turn", async () => {
      const backend = await open({
        lead: "only_when_asked",
        resumeBlockId: "q1",
        turns: [
          storedTurn({
            task_id: "ask1",
            message: "",
            reply: "",
            ask_user: {
              question: "Which level should it start at?",
              options: ["Beginner"],
              closed: false,
            },
          }),
        ],
      });

      expect(await inThread().findByText("Which level should it start at?")).toBeInTheDocument();
      fireEvent.click(await inThread().findByRole("button", { name: "Beginner" }));

      await waitFor(() => expect(backend.taskInputs(0)).toMatchObject({ message: "Beginner" }));
    });

    // The server closes every stored question but the newest turn's. A closed card
    // must render disabled, or a reload would let the learner answer it a second time.
    it("draws a stored question a later turn closed without a way to answer it", async () => {
      await open({
        lead: "only_when_asked",
        resumeBlockId: "q1",
        turns: [
          storedTurn({
            task_id: "ask1",
            message: "",
            reply: "",
            ask_user: { question: "Which level?", options: ["Beginner"], closed: true },
          }),
        ],
      });

      expect(await inThread().findByText("Which level?")).toBeInTheDocument();
      expect(inThread().getByRole("button", { name: "Beginner" })).toBeDisabled();
    });

    it("keeps a failed turn visible with the error and sends it again with Try again", async () => {
      const backend = await open({ lead: "lead_every_section" });
      backend.state.tasksFail = true;
      await click("Start");
      await click("Explain differently");

      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.getByText("Please explain this a different way.")).toBeInTheDocument();
      expect(await chip("Try again")).toBeInTheDocument();
      // Nothing was stored, so the thread was not read again.
      expect(backend.callsTo("/agent/lesson-threads/e1/l1")).toHaveLength(1);

      backend.state.tasksFail = false;
      await click("Try again");

      expect(await screen.findByText("Tutor reply.")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      // Once the thread is read again, the stored turn replaces the unsaved messages: each line shows once.
      await waitFor(() => expect(backend.callsTo("/agent/lesson-threads/e1/l1")).toHaveLength(2));
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
      });
      expect(screen.getAllByText("Please explain this a different way.")).toHaveLength(1);
      expect(screen.getAllByText("Tutor reply.")).toHaveLength(1);
      // Two requests: the one that failed, and the retry that was stored.
      expect(backend.tasks()).toHaveLength(2);
      expect(backend.state.turns).toHaveLength(1);
    });

    // The requests a lesson opens with, whatever the number of stored turns. One lesson-wide
    // attempts read covers both quiz blocks, not one request per quiz block or per turn. A
    // turn's event log is never read. Here the backend is an older server without the lesson
    // bootstrap (item 472 slice 2): the page probes the aggregate once and falls back.
    const LESSON_OPEN_REQUESTS = [
      "GET /agent/lesson-threads/e1/l1",
      "GET /agent/status",
      "GET /enrollments/e1",
      "GET /enrollments/e1/attempts?lesson_id=l1&limit=100",
      "GET /enrollments/e1/lessons/l1",
      "GET /enrollments/e1/lessons/l1/bootstrap",
      "GET /enrollments/e1/notes/h1",
      "GET /lesson-settings",
      "GET /releases/rel1",
    ].sort();

    it("makes the same requests for 0, 1, 5 and 10 stored turns, with no event read", async () => {
      const row = {
        type: "tool" as const,
        key: "c1",
        call_id: "c1",
        name: "lesson.read",
        label: "Reading lesson 'Angles'",
        kind: "read",
        args: "lesson_id=l1",
        status: "ok" as const,
        summary: "6 blocks",
        duration_ms: 300,
      };
      for (const count of [0, 1, 5, 10]) {
        // Each iteration is a fresh page load, so the aggregate probe is not remembered
        // from the one before (the client remembers it for one page load, in production).
        resetLessonBootstrapCache();
        const turns = Array.from({ length: count }, (_, index) =>
          storedTurn({
            task_id: `old${index + 1}`,
            message: `Question ${index + 1}`,
            reply: `Answer ${index + 1}`,
            created_at: `2026-11-06T09:${String(index).padStart(2, "0")}:00Z`,
            activity: [{ ...row, key: `c${index + 1}`, call_id: `c${index + 1}` }],
          }),
        );
        const backend = await open({ lead: "only_when_asked", turns });
        if (count) await inThread().findByText(`Answer ${count}`);
        await act(async () => {
          await new Promise(resolve => setTimeout(resolve, 50));
        });

        // Compared request by request, so a request that appears only at some count cannot hide.
        const requests = backend.calls.map(call => `${call.init?.method ?? "GET"} ${call.path}`).sort();
        expect(requests, `requests with ${count} stored turns`).toEqual(LESSON_OPEN_REQUESTS);
        expect(backend.calls.filter(call => call.path.includes("/events"))).toHaveLength(0);
        cleanup();
      }
    });
  });

  describe("without the tutor", () => {
    it("steps and answers with no composer and no model chips, and says so", async () => {
      const backend = await open({ lead: "lead_every_section", available: false });

      expect(
        await screen.findByText("Reading and practice still work without the AI Companion."),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("textbox", { name: "Ask the AI Companion about this lesson…" }),
      ).not.toBeInTheDocument();

      await click("Start");
      await click("Next");
      await inThread().findByText("Which pair is complementary?");
      expect(screen.queryByRole("button", { name: "Explain differently" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Show an example" })).not.toBeInTheDocument();
      expect(backend.tasks()).toHaveLength(0);
    });
  });

  describe("the edges of a lesson", () => {
    it("ends with the closing and a way on after the last block", async () => {
      await open({
        lead: "only_when_asked",
        resumeBlockId: "q2",
        completed: blocks.filter(block => !block.type.startsWith("quiz.")).map(block => block.id),
      });

      const closing = await screen.findByRole("region", { name: "Navigate" });
      expect(
        within(closing).getByText("You have reached the end of this lesson."),
      ).toBeInTheDocument();
      expect(within(closing).getByRole("link", { name: "Resume lesson" })).toHaveAttribute(
        "href",
        "/learn/courses/e1/lessons/l2",
      );
      expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();
    });

    it("renders the opener and the closing for a lesson with no blocks", async () => {
      await open({ lead: "kick_off_each_lesson", lessonId: "l2", lessonBlocks: [] });

      expect(await screen.findByText("Today: Triangles")).toBeInTheDocument();
      expect(screen.queryByText(/Sections:/)).not.toBeInTheDocument();
      expect(screen.getByText("You have reached the end of this lesson.")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Back to course overview" })).toHaveAttribute(
        "href",
        "/learn/courses/e1",
      );
      expect(screen.getByRole("link", { name: "Back to course" })).toHaveAttribute(
        "href",
        "/learn/courses/e1",
      );
      expect(screen.queryByRole("button", { name: "Start" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();
    });

    it("counts one section for a lesson with no headings", async () => {
      await open({
        lead: "only_when_asked",
        lessonBlocks: blocks.filter(block => block.id === "r1" || block.id === "q1"),
      });

      expect(await screen.findByText("Sections: 1 · Questions: 1")).toBeInTheDocument();
      await click("Start");
      expect(await inThread().findByText("Two angles add to 90 degrees.")).toBeInTheDocument();
      await click("Next");
      expect(await inThread().findByText("Which pair is complementary?")).toBeInTheDocument();
      expect(screen.getByText("You have reached the end of this lesson.")).toBeInTheDocument();
    });
  });

  it("switches to the lesson at the block the learner reached", async () => {
    await open({ lead: "only_when_asked" });
    await click("Start");
    await inThread().findByText("Two angles add to 90 degrees.");

    fireEvent.click(screen.getByRole("radio", { name: "Read" }));

    expect(await screen.findByRole("radio", { name: "Guided" })).toBeInTheDocument();
    expect(window.location.search).toContain("mode=lesson");
    expect(window.location.hash).toBe("#block-r1");
  });
});
