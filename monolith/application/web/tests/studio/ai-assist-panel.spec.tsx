import "./setup";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AIAssistPanel } from "@/features/studio/agent/AIAssistPanel";
import { contentOf, lesson, module, renderWorkspace } from "./helpers";

const api = vi.hoisted(() => vi.fn());

vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: api,
}));

const COURSE = "course";
const LESSON = "l1";

const DRAFTED = [
  {
    id: "block-q1",
    type: "quiz.single_choice",
    schemaVersion: 1,
    visibility: "learner",
    data: {
      prompt: "What is a right angle?",
      options: [
        { id: "a", text: "90 degrees" },
        { id: "b", text: "180 degrees" },
      ],
      answer: { option_id: "a" },
      explanation: "A right angle is 90 degrees.",
    },
  },
  {
    id: "block-q2",
    type: "quiz.true_false",
    schemaVersion: 1,
    visibility: "learner",
    data: {
      prompt: "An acute angle is less than 90 degrees.",
      answer: { value: true },
      explanation: "Acute means less than a right angle.",
    },
  },
];

const PREVIEW = {
  blocks: {
    lesson_id: LESSON,
    added: [
      { type: "quiz.single_choice", title: "What is a right angle?", index: 0 },
      { type: "quiz.true_false", title: "An acute angle is less than 90 degrees.", index: 1 },
    ],
    updated: [],
    removed: [],
  },
};

function draftedOps() {
  return DRAFTED.map((block, index) => ({
    op: "add_block",
    lesson_id: LESSON,
    block,
    index,
  }));
}

function proposalEvent(proposalId = "p1") {
  return {
    events: [
      { seq: 1, type: "status", payload: { code: "drafting" } },
      {
        seq: 2,
        type: "proposal",
        payload: {
          id: proposalId,
          kind: "course_ops",
          status: "pending",
          base_revision: 3,
          summary: "Add quiz.single_choice block; Add quiz.true_false block",
          ops: 2,
          changes: ["Add quiz.single_choice block", "Add quiz.true_false block"],
          preview: PREVIEW,
        },
      },
    ],
    next_seq: 2,
    done: false,
  };
}

/** One stored proposal with its ops, as `GET /courses/{id}/proposals` returns it. */
function storedProposal(proposalId = "p1") {
  return {
    id: proposalId,
    course_id: COURSE,
    base_revision: 3,
    status: "pending",
    summary: "Add quiz.single_choice block; Add quiz.true_false block",
    ops: draftedOps(),
    task_id: proposalId,
  };
}

function fixture() {
  return contentOf([
    module("m1", "Module 1", 0, [
      lesson(LESSON, "Angles", 0, [
        {
          id: "b1",
          type: "heading",
          schemaVersion: 1,
          data: { text: "Angles", level: 2 },
          visibility: "learner",
        },
      ]),
    ]),
  ]);
}

interface RouteOptions {
  available?: boolean;
  /** Fixed list reply; by default the row appears once the task has started. */
  proposals?: unknown[];
  events?: () => unknown;
  /** Replace the accept reply; a thrown value is the server's refusal. */
  accept?: () => unknown;
}

function serve(options: RouteOptions = {}) {
  const available = options.available ?? true;
  // The row commits with the task's output, so the list only carries it once the task started.
  let started = false;
  api.mockImplementation(async (path: string, init?: { method?: string }) => {
    const method = init?.method ?? "GET";
    if (path === "/agent/status") {
      return {
        available,
        reason: available ? null : "not_configured",
        message: available
          ? "AI assistance is available."
          : "AI assistance is not configured. Reading, practice and planning work without it.",
        model: "test-model",
      };
    }
    if (path === `/courses/${COURSE}/proposals?status=pending`) {
      if (options.proposals) return { items: options.proposals };
      return { items: started ? [storedProposal()] : [] };
    }
    if (path === "/agent/tasks" && method === "POST") {
      started = true;
      return { id: "t1" };
    }
    if (path.startsWith("/agent/tasks/t1/events")) {
      return options.events ? options.events() : proposalEvent();
    }
    if (path === "/agent/tasks/t1") return { id: "t1", state: "running" };
    if (path === "/agent/tasks/t1/cancel" && method === "POST") return { id: "t1" };
    if (path === "/proposals/p1/accept" && method === "POST") {
      return options.accept ? options.accept() : { revision: 4, target: {} };
    }
    if (path === "/proposals/p1/discard" && method === "POST") {
      return { id: "p1", status: "discarded" };
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  });
}

function renderPanel(overrides: { lessonId?: string | null; sync?: () => Promise<void> } = {}) {
  const lessonId = overrides.lessonId === undefined ? LESSON : overrides.lessonId;
  return renderWorkspace(
    <AIAssistPanel
      courseId={COURSE}
      lessonId={lessonId}
      lessonTitle="Angles"
      onLessonCommitted={overrides.sync ?? (async () => undefined)}
    />,
    { content: fixture(), lessonId },
  );
}

function calledPaths() {
  return api.mock.calls.map(([path]) => path as string);
}

function accepted() {
  return api.mock.calls.filter(([path]) => path === "/proposals/p1/accept");
}

/**
 * Calls that would change the draft: anything but starting or cancelling the task and discarding
 * the proposal. None of those three is a write to the course.
 */
function draftWrites() {
  return api.mock.calls.filter(([path, init]) => {
    const method = (init as { method?: string } | undefined)?.method ?? "GET";
    if (method === "GET") return false;
    return (
      path !== "/agent/tasks" &&
      !path.endsWith("/cancel") &&
      path !== "/proposals/p1/discard"
    );
  });
}

beforeEach(() => {
  api.mockReset();
  serve();
});

describe("AI Assist panel", () => {
  it("offers prompt chips and an input on an idle builder", async () => {
    renderPanel();
    expect(
      await screen.findByRole("button", { name: "Draft a quiz for this lesson" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add 3 questions on Angles" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make a quiz" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask the AI builder" })).toBeEnabled();
  });

  it("asks, drafts and shows the quiz through the learner block renderer, not as JSON", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Draft a quiz for this lesson" }));

    // The turn's proposal event names the staged proposal; its blocks come from the op, read
    // from the stored proposal the list returns.
    expect(await screen.findByRole("region", { name: "Drafted quiz" })).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith(
      "/agent/tasks",
      expect.objectContaining({
        method: "POST",
        body: {
          task_type: "assist_quiz",
          inputs: {
            course_id: COURSE,
            lesson_id: LESSON,
            prompt: "Draft a quiz for this lesson",
          },
        },
      }),
    );
    const preview = screen.getByRole("region", { name: "Drafted quiz" });
    // The learner renderer draws the real block: the question as a legend, the options as choices.
    expect(within(preview).getByText("What is a right angle?")).toBeInTheDocument();
    expect(within(preview).getByLabelText("90 degrees")).toBeInTheDocument();
    expect(within(preview).getByText("An acute angle is less than 90 degrees.")).toBeInTheDocument();
    expect(within(preview).getAllByText("New")).toHaveLength(2);
    // The answer key never leaks into the draft preview, and no raw JSON is drawn.
    expect(within(preview).queryByText("A right angle is 90 degrees.")).toBeNull();
    expect(within(preview).queryByText(/"type":/)).toBeNull();
    expect(within(preview).getByRole("button", { name: "Keep" })).toBeEnabled();
    expect(within(preview).getByRole("button", { name: "Discard" })).toBeEnabled();
  });

  it("Keep accepts the proposal once and pulls the committed draft in place", async () => {
    const sync = vi.fn(async () => undefined);
    renderPanel({ sync });
    fireEvent.click(await screen.findByRole("button", { name: "Draft a quiz for this lesson" }));
    const preview = await screen.findByRole("region", { name: "Drafted quiz" });
    fireEvent.click(within(preview).getByRole("button", { name: "Keep" }));

    expect(await screen.findByText("Added to the lesson")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Drafted quiz" })).toBeNull();
    expect(accepted()).toHaveLength(1);
    expect(accepted()[0][1]).toEqual(expect.objectContaining({ method: "POST", revision: 3 }));
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("Discard discards the proposal and writes nothing", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Draft a quiz for this lesson" }));
    const preview = await screen.findByRole("region", { name: "Drafted quiz" });
    fireEvent.click(within(preview).getByRole("button", { name: "Discard" }));

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith("/proposals/p1/discard", { method: "POST" }),
    );
    expect(accepted()).toHaveLength(0);
    // No draft write of any kind: only the discard itself went out as a mutation.
    expect(draftWrites()).toHaveLength(0);
    expect(calledPaths()).not.toContain(`/courses/${COURSE}/ops`);
    expect(calledPaths().some(path => path === `/courses/${COURSE}`)).toBe(false);
  });

  it("Stop cancels the task and leaves no proposal", async () => {
    // A draft whose log never finishes: Stop is the only way out.
    serve({
      events: () => ({
        events: [{ seq: 1, type: "status", payload: { code: "drafting" } }],
        next_seq: 1,
        done: false,
      }),
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Draft a quiz for this lesson" }));
    expect(await screen.findByText("Drafting…")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith("/agent/tasks/t1/cancel", { method: "POST" }),
    );
    await waitFor(() => expect(screen.queryByText("Drafting…")).toBeNull());
    expect(screen.queryByRole("region", { name: "Drafted quiz" })).toBeNull();
    expect(accepted()).toHaveLength(0);
    expect(draftWrites()).toHaveLength(0);
  });

  it("a 409 from Keep says the lesson changed, offers Ask again and never offers Keep", async () => {
    const { PlatformApiError } = await import("@/shared/api/platform");
    serve({
      accept: () => {
        throw new PlatformApiError(409, {
          code: "proposal_stale",
          message: "This proposal is out of date",
          details: { index: 0 },
          request_id: "req",
        });
      },
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Draft a quiz for this lesson" }));
    const preview = await screen.findByRole("region", { name: "Drafted quiz" });
    fireEvent.click(within(preview).getByRole("button", { name: "Keep" }));

    expect(
      await screen.findByText("This lesson changed while it was drafting. Ask again."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask again" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Discard" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Keep" })).toBeNull();
  });

  it("disables only the input when the agent is unavailable and says why", async () => {
    serve({ available: false });
    renderPanel();
    const input = await screen.findByRole("textbox", { name: "Ask the AI builder" });
    await waitFor(() => expect(input).toBeDisabled());
    expect(
      screen.getByText(
        /AI assistance is not configured\. Reading, practice and planning work without it\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Build manually/)).toBeInTheDocument();
    // Nothing structural is blocked: the panel is present with its heading.
    expect(screen.getByRole("heading", { name: "AI Assist" })).toBeInTheDocument();
  });

  it("shows a select-a-lesson state and a disabled input with no lesson", async () => {
    renderPanel({ lessonId: null });
    const input = await screen.findByRole("textbox", { name: "Ask the AI builder" });
    await waitFor(() => expect(input).toBeDisabled());
    expect(screen.getByText("Select a lesson to ask the AI builder")).toBeInTheDocument();
  });

  it("shows a pending proposal again after a reload", async () => {
    serve({ proposals: [storedProposal()] });
    renderPanel();
    expect(await screen.findByRole("region", { name: "Drafted quiz" })).toBeInTheDocument();
    expect(screen.getByText("What is a right angle?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep" })).toBeInTheDocument();
  });

  it("names the limit a refused draft hit and offers fewer questions", async () => {
    const { PlatformApiError } = await import("@/shared/api/platform");
    api.mockImplementation(async (path: string) => {
      if (path === "/agent/status") return { available: true, reason: null, message: "", model: "m" };
      if (path === `/courses/${COURSE}/proposals?status=pending`) return { items: [] };
      if (path === "/agent/tasks") {
        throw new PlatformApiError(429, {
          code: "rate_limited",
          message: "Daily assistance limit reached",
          details: { scope: "spend", field: "daily_tokens", limit: 100000 },
          request_id: "req",
        });
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Draft a quiz for this lesson" }));

    expect(await screen.findByText("This draft stopped at its token limit")).toBeInTheDocument();
    expect(screen.getByText("Ask for fewer questions")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("shows the unfinished state when a task ends with no proposal, and Retry asks again", async () => {
    let posted = 0;
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path === "/agent/status") return { available: true, reason: null, message: "", model: "m" };
      if (path === `/courses/${COURSE}/proposals?status=pending`) return { items: [] };
      if (path === "/agent/tasks" && init?.method === "POST") {
        posted += 1;
        return { id: `t${posted}` };
      }
      if (path.startsWith("/agent/tasks/") && path.endsWith("/events")) {
        return { events: [], next_seq: 0, done: true };
      }
      if (path.startsWith("/agent/tasks/")) return { id: "t", state: "succeeded" };
      throw new Error(`Unexpected request: ${path}`);
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Draft a quiz for this lesson" }));
    expect(await screen.findByText("That draft did not finish")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(posted).toBe(2));
  });
});
