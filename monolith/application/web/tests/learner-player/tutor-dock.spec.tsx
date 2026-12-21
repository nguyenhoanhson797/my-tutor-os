import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import { LessonSessionProvider } from "@/features/player/useLessonSession";
import { TutorDock } from "@/features/player/TutorDock";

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

const blocks = [
  { id: "b1", type: "heading", schemaVersion: 1, data: { text: "The proof", level: 2 } },
  { id: "q1", type: "rich_text", schemaVersion: 1, data: { markdown: "A short body." } },
];

const release = {
  id: "r1",
  course_id: "c1",
  title: "Course",
  description: "",
  release_number: 1,
  content_hash: "h",
  published_at: "2026-04-01T00:00:00Z",
  modules: [{ id: "m1", title: "Module", position: 1, lessons: [{ id: "l1", title: "Lesson", position: 1, blocks }] }],
};

const reader = {
  enrollment_id: "e1",
  release_id: "r1",
  lesson: { id: "l1", title: "Lesson", position: 1, blocks },
  asset_refs: [],
  progress: { completed_block_ids: [], resume_block_id: null, practice_state: {} },
  assessment_policy: { max_attempts: 2, feedback: "immediate" },
};

function baseRespond(path: string): unknown {
  const base = path.split("?")[0];
  if (base === "/enrollments/e1") {
    return {
      id: "e1",
      release_id: "r1",
      course_id: "c1",
      learner_id: "u1",
      status: "active",
      resume_lesson_id: "l1",
      completed_lesson_ids: [],
      progress_percent: 10,
    };
  }
  if (base === "/releases/r1") return release;
  if (base === "/enrollments/e1/lessons/l1") return reader;
  if (base === "/learning-profile") {
    return { revision: 1, availability: [], preferences: { time_zone: "UTC" } };
  }
  if (base === "/agent/status") return { available: true, reason: null, model: "test-model" };
  return {};
}

function renderDock() {
  return render(
    <LessonSessionProvider enrollmentId="e1" lessonId="l1">
      <TutorDock />
    </LessonSessionProvider>,
  );
}

function answerTask() {
  return async (path: string, options?: { method?: string; body?: unknown }) => {
    const base = path.split("?")[0];
    if (base === "/agent/tasks" && options?.method === "POST") return { id: "t1" } as never;
    if (base === "/agent/tasks/t1/events") {
      return {
        events: [
          { seq: 1, type: "content", payload: { text: "Because x is positive." } },
          { seq: 2, type: "done", payload: {} },
        ],
        next_seq: 2,
        done: true,
      } as never;
    }
    return baseRespond(path) as never;
  };
}

/** The same turn, but narrated: a tool pair, streamed deltas and the final content. */
function narratedTask() {  return async (path: string, options?: { method?: string; body?: unknown }) => {
    const base = path.split("?")[0];
    if (base === "/agent/tasks" && options?.method === "POST") return { id: "t1" } as never;
    if (base === "/agent/tasks/t1/events") {
      return {
        events: [
          {
            seq: 1,
            type: "tool_call",
            payload: {
              call_id: "c1",
              name: "lesson.read",
              label: "Reading the lesson",
              kind: "read",
              args: "lesson_id=l1",
            },
          },
          {
            seq: 2,
            type: "tool_result",
            payload: { call_id: "c1", ok: true, summary: "12 blocks", duration_ms: 120 },
          },
          { seq: 3, type: "content_delta", payload: { text: "Because x " } },
          { seq: 4, type: "content_delta", payload: { text: "is positive." } },
          { seq: 5, type: "content", payload: { text: "Because x is positive." } },
        ],
        next_seq: 5,
        done: true,
      } as never;
    }
    return baseRespond(path) as never;
  };
}

/** An answer written as Markdown: bold, inline code, both lists and a link. */
function markdownTask() {
  return async (path: string, options?: { method?: string; body?: unknown }) => {
    const base = path.split("?")[0];
    if (base === "/agent/tasks" && options?.method === "POST") return { id: "t1" } as never;
    if (base === "/agent/tasks/t1/events") {
      return {
        events: [
          {
            seq: 1,
            type: "content",
            payload: {
              text: "**Because** x is `positive`:\n\n1. First\n2. Second\n\n- Note\n\n[Proof](https://example.com/proof)",
            },
          },
          { seq: 2, type: "done", payload: {} },
        ],
        next_seq: 2,
        done: true,
      } as never;
    }
    return baseRespond(path) as never;
  };
}

beforeEach(() => {
  vi.mocked(platformFetch).mockImplementation(async (path: string) => baseRespond(path) as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("tutor dock", () => {
  // The failure this pins: the panel spent one row on a title and another on the
  // tabs, so the tutor was two header rows deep under an already slim bar.
  it("keeps one header row with the tabs and the close control", async () => {
    render(
      <LessonSessionProvider enrollmentId="e1" lessonId="l1">
        <TutorDock onClose={vi.fn()} />
      </LessonSessionProvider>,
    );
    const tabs = await screen.findByRole("tablist", { name: "Lesson panel" });
    const header = tabs.closest("header");
    expect(header).not.toBeNull();
    expect(within(header as HTMLElement).getByRole("tab", { name: "Tutor" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(within(header as HTMLElement).getByRole("tab", { name: "Notes" })).toBeInTheDocument();
    expect(
      within(header as HTMLElement).getByRole("button", { name: "Hide tutor" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "AI Tutor" })).toBeNull();
  });

  it("anchors the turn to the block the learner is reading", async () => {
    vi.mocked(platformFetch).mockImplementation(answerTask() as never);
    renderDock();

    const section = await screen.findByText("§1");
    expect(section).toBeInTheDocument();
    // The section number sits on the chip's resting and hover (brand-soft) backgrounds.
    expect(section).toHaveClass("text-brand-soft-foreground");
    expect(screen.getByText("The proof")).toBeInTheDocument();

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Why?" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", keyCode: 13 });

    await waitFor(() =>
      expect(vi.mocked(platformFetch).mock.calls.some(([path]) => String(path) === "/agent/tasks")).toBe(true),
    );
    const call = vi.mocked(platformFetch).mock.calls.find(([path]) => String(path) === "/agent/tasks");
    expect(call?.[1]).toMatchObject({
      body: {
        task_type: "learner_chat",
        inputs: { message: "Why?", enrollment_id: "e1", lesson_id: "l1", block_ids: ["b1"] },
      },
    });
    expect(await screen.findByText("Because x is positive.")).toBeInTheDocument();
  });

  it("saves an answer into the anchored block's note, creating it when absent", async () => {
    vi.mocked(platformFetch).mockImplementation((async (
      path: string,
      options?: { method?: string; body?: unknown },
    ) => {
      const base = path.split("?")[0];
      if (base === "/enrollments/e1/notes/b1") {
        if (options?.method === "PUT") {
          const body = options.body as { text: string };
          return {
            enrollment_id: "e1",
            block_id: "b1",
            text: body.text,
            reflection: "",
            bookmarked: false,
            updated_at: "2026-05-01T10:00:00Z",
          } as never;
        }
        // No note exists yet.
        throw new Error("not_found");
      }
      return answerTask()(path, options) as never;
    }) as never);

    renderDock();
    await screen.findByText("§1");
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Why?" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", keyCode: 13 });

    fireEvent.click(await screen.findByRole("button", { name: "Save to notes" }));
    expect(await screen.findByText("Saved to your notes.")).toBeInTheDocument();

    const put = vi
      .mocked(platformFetch)
      .mock.calls.find(
        ([path, options]) =>
          String(path).split("?")[0] === "/enrollments/e1/notes/b1" &&
          (options as { method?: string } | undefined)?.method === "PUT",
      );
    expect((put?.[1] as { body: { text: string } }).body.text).toBe("Because x is positive.");
  });

  it("stays honest when the agent is disabled", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/agent/status") {
        return { available: false, reason: "disabled", model: null } as never;
      }
      return baseRespond(path) as never;
    });
    renderDock();

    expect(await screen.findByText("AI Companion is unavailable")).toBeInTheDocument();
    expect(
      screen.getByText("Reading and practice still work without the AI Companion."),
    ).toBeInTheDocument();
  });

  // The failure this pins: the narration was invisible, so a turn that read the
  // lesson looked like a slow, empty reply, and streamed deltas plus the final
  // content could show the answer twice.
  it("shows the turn's tools and streams its answer once", async () => {
    vi.mocked(platformFetch).mockImplementation(narratedTask() as never);
    renderDock();
    await screen.findByText("§1");

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Why?" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", keyCode: 13 });

    const answer = await screen.findByText("Because x is positive.");
    expect(screen.getAllByText("Because x is positive.")).toHaveLength(1);
    // Only the answer is announced; the rows are explicitly quiet.
    expect(answer.closest('[aria-live="polite"]')).not.toBeNull();

    // The turn finished, so its one step waits behind the count.
    const summary = screen.getByRole("button", { name: "1 step" });
    expect(summary).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(summary);

    const row = screen.getByText("Reading the lesson").closest("li");
    expect(row).not.toHaveAttribute("aria-live");
    expect(screen.getByText(/12 blocks · 120 ms/)).toBeInTheDocument();
    expect(screen.getByText("Done")).toBeInTheDocument();
  });

  it("renders an assistant answer as Markdown in the dock", async () => {
    vi.mocked(platformFetch).mockImplementation(markdownTask() as never);
    renderDock();
    await screen.findByText("§1");

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Why?" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", keyCode: 13 });

    const strong = await screen.findByText("Because");
    expect(strong.tagName).toBe("STRONG");
    const bubble = strong.closest("li") as HTMLElement;
    expect(bubble.querySelector("code")?.textContent).toBe("positive");
    expect([...bubble.querySelectorAll("ol > li")].map(li => li.textContent)).toEqual([
      "First",
      "Second",
    ]);
    expect(bubble.querySelectorAll("ul > li")).toHaveLength(1);
    expect(bubble.querySelector('a[href="https://example.com/proof"]')?.textContent).toBe(
      "Proof",
    );
  });
});
