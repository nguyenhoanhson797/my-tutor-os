import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";
import { LessonPlayer } from "@/features/player/LessonPlayer";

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
  { id: "b1", type: "rich_text", schemaVersion: 1, data: { markdown: "Welcome to React." } },
  {
    id: "q1",
    type: "quiz.single_choice",
    schemaVersion: 1,
    data: {
      prompt: "What is JSX?",
      options: [
        { id: "a", text: "Syntax extension" },
        { id: "b", text: "Database" },
      ],
    },
  },
  {
    id: "f1",
    type: "flashcards",
    schemaVersion: 1,
    data: { cards: [{ id: "c1", front: "Front 1", back: "Back 1" }] },
  },
  {
    id: "r1",
    type: "reflection",
    schemaVersion: 1,
    data: { prompt: "What did you learn?" },
  },
];

const release = {
  id: "r1",
  course_id: "c1",
  title: "Fullstack Engineering",
  description: "",
  release_number: 2,
  content_hash: "h",
  published_at: "2026-04-01T00:00:00Z",
  modules: [
    {
      id: "m1",
      title: "Frontend Engineering",
      position: 1,
      lessons: [
        { id: "l1", title: "React Components", position: 1, blocks },
        { id: "l2", title: "State Management", position: 2, blocks: [] },
      ],
    },
  ],
};

const lessonReader = {
  enrollment_id: "e1",
  release_id: "r1",
  lesson: { id: "l1", title: "React Components", position: 1, blocks },
  asset_refs: [],
  progress: { completed_block_ids: [], resume_block_id: null, practice_state: {} },
  assessment_policy: { max_attempts: 2, feedback: "immediate" },
};

// The server only expands feedback after the lesson is complete when the
// release policy is after_completion.
const afterCompletionReader = {
  ...lessonReader,
  assessment_policy: { max_attempts: 2, feedback: "after_completion" },
};

const reflectionBlock = blocks.find(block => block.id === "r1")!;

const reflectionOnlyReader = {
  ...lessonReader,
  lesson: { ...lessonReader.lesson, blocks: [reflectionBlock] },
};

const attempt = {
  id: "a1",
  block_id: "q1",
  attempt_number: 1,
  score: 1,
  max_score: 1,
  passed: true,
  feedback: { message: "Correct", correct: true, explanation: "JSX is a syntax extension." },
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
  if (base === "/enrollments/e1/lessons/l1") return lessonReader;
  if (base === "/enrollments/e1/attempts") return { items: [], next_cursor: null };
  if (base === "/learning-profile") {
    return { revision: 1, availability: [], preferences: { time_zone: "UTC" } };
  }
  if (base === "/agent/status") return { available: true, reason: null, model: "test-model" };
  if (base === "/enrollments/e1/notes/b1") {
    return {
      enrollment_id: "e1",
      block_id: "b1",
      text: "",
      reflection: "",
      bookmarked: false,
      updated_at: null,
    };
  }
  return {};
}

beforeEach(() => {
  vi.mocked(platformFetch).mockImplementation(async (path: string) => baseRespond(path) as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("lesson player", () => {
  it("renders the learner blocks and never shows the answer before submit", async () => {
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);

    expect(await screen.findByText("Welcome to React.")).toBeInTheDocument();
    expect(screen.getByText("What is JSX?")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Syntax extension" })).toBeInTheDocument();
    expect(screen.getByText("Front 1")).toBeInTheDocument();
    expect(screen.getByText("What did you learn?")).toBeInTheDocument();
    expect(screen.queryByText("JSX is a syntax extension.")).not.toBeInTheDocument();
  });

  it("submits a quiz only when the learner asks and shows server feedback", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path.split("?")[0] === "/enrollments/e1/attempts" && options?.method === "POST") {
        return attempt as never;
      }
      return baseRespond(path) as never;
    });
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);

    fireEvent.click(await screen.findByRole("radio", { name: "Syntax extension" }));
    expect(
      vi
        .mocked(platformFetch)
        .mock.calls.some(
          ([path, options]) =>
            String(path).endsWith("/attempts") &&
            (options as { method?: string } | undefined)?.method === "POST",
        ),
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Submit answer" }));

    expect(await screen.findByText("Correct")).toBeInTheDocument();
    expect(screen.getByText("JSX is a syntax extension.")).toBeInTheDocument();
    const call = vi
      .mocked(platformFetch)
      .mock.calls.find(
        ([path, options]) =>
          String(path).endsWith("/attempts") &&
          (options as { method?: string } | undefined)?.method === "POST",
      );
    expect(call?.[1]).toMatchObject({
      method: "POST",
      body: {
        lesson_id: "l1",
        block_id: "q1",
        response: { option_id: "a" },
      },
    });
    expect((call?.[1] as { body: Record<string, unknown> }).body).not.toHaveProperty("answer");
  });

  it("saves flashcard confidence and the lesson progress", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path.split("?")[0] === "/enrollments/e1/progress" && options?.method === "PUT") {
        return {
          completed_block_ids: [],
          completed_lesson_ids: [],
          progress_percent: 10,
          resume_lesson_id: "l1",
          practice_state: { f1: { c1: "confident" } },
        } as never;
      }
      return baseRespond(path) as never;
    });
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Reveal answer" }));
    expect(screen.getByText("Back 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confident" }));

    expect(await screen.findByText("Flashcard confidence saved.")).toBeInTheDocument();
    const call = vi
      .mocked(platformFetch)
      .mock.calls.find(
        ([path, options]) =>
          String(path).endsWith("/progress") &&
          (options as { method?: string } | undefined)?.method === "PUT",
      );
    expect(call?.[1]).toMatchObject({
      body: {
        lesson_id: "l1",
        completed_block_ids: ["f1"],
        practice_state: { f1: { c1: "confident" } },
      },
    });
  });

  it("saves a private note for the selected block", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path.split("?")[0] === "/enrollments/e1/notes/b1") {
        if (options?.method === "PUT") {
          return {
            enrollment_id: "e1",
            block_id: "b1",
            text: (options as { body: { text: string } }).body.text,
            reflection: "",
            bookmarked: false,
            updated_at: "2026-04-30T10:00:00Z",
          } as never;
        }
        return baseRespond(path) as never;
      }
      return baseRespond(path) as never;
    });
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);

    await screen.findByText("Welcome to React.");
    fireEvent.click(screen.getByRole("button", { name: "Private note on Welcome to React." }));

    const note = await screen.findByLabelText("Note");
    fireEvent.change(note, { target: { value: "Remember JSX." } });
    fireEvent.click(screen.getByRole("button", { name: "Save private note" }));

    expect(await screen.findByText("Private note saved.")).toBeInTheDocument();
    const call = vi
      .mocked(platformFetch)
      .mock.calls.find(
        ([path, options]) =>
          String(path).endsWith("/notes/b1") &&
          (options as { method?: string } | undefined)?.method === "PUT",
      );
    expect((call?.[1] as { body: { text: string } }).body.text).toBe("Remember JSX.");
  });

  it("shows the lesson progress", async () => {
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);
    // Progress is now a quiet line (no card heading): the label is the
    // progressbar's aria-label, the visible text is the block count.
    expect(await screen.findByLabelText("Lesson progress")).toBeInTheDocument();
    expect(screen.getByText("0 of 4 blocks completed")).toBeInTheDocument();
  });

  // The failure this pins: two elements sharing one id break #block-<id> navigation and assistive tech.
  it("gives every block exactly one anchor id, quizzes included", async () => {
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);
    await screen.findByText("Welcome to React.");

    for (const block of blocks) {
      expect(document.querySelectorAll(`[id="block-${block.id}"]`)).toHaveLength(1);
    }
  });

  it("keeps the course and lesson title and the progress in the compact player bar", async () => {
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);

    const crumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    const bar = crumb.closest("header");
    expect(bar).not.toBeNull();
    expect(within(bar as HTMLElement).getByText("Fullstack Engineering")).toBeInTheDocument();
    expect(within(bar as HTMLElement).getByText("React Components")).toBeInTheDocument();
    expect(within(bar as HTMLElement).getByText("0 of 4 blocks completed")).toBeInTheDocument();
    expect(within(bar as HTMLElement).getByLabelText("Lesson progress")).toBeInTheDocument();
  });

  it("puts the lesson blocks on a card sheet so the page pattern never runs behind the text", async () => {
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);

    const sheet = (await screen.findByText("Welcome to React.")).closest(".bg-card");
    expect(sheet).not.toBeNull();
    expect(sheet).toContainElement(screen.getByText("Front 1"));
  });

  // The failure this pins: an inline brand fill beat the themed disabled look on the exhausted button.
  it("leaves the exhausted practice button to the theme instead of painting it brand", async () => {
    vi.mocked(platformFetch).mockImplementation(
      async (path: string, options?: { method?: string }) => {
        const base = path.split("?")[0];
        if (base === "/enrollments/e1/attempts" && options?.method !== "POST") {
          return {
            items: [{ ...attempt, attempt_number: 2, passed: false }],
            next_cursor: null,
          } as never;
        }
        return baseRespond(path) as never;
      },
    );
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);

    const button = await screen.findByRole("button", { name: "Attempt limit reached" });
    expect(button).toBeDisabled();
    expect(button.getAttribute("style") ?? "").not.toContain("--color-brand");
    expect(button.style.backgroundColor).toBe("");
  });

  it("restores prior attempts and after-completion feedback after reload", async () => {
    vi.mocked(platformFetch).mockImplementation(
      async (path: string, options?: { method?: string }) => {
        const base = path.split("?")[0];
        if (base === "/enrollments/e1/lessons/l1") return afterCompletionReader as never;
        if (base === "/enrollments/e1/attempts" && options?.method !== "POST") {
          return { items: [attempt], next_cursor: null } as never;
        }
        return baseRespond(path) as never;
      },
    );
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);

    expect(await screen.findByText("Correct")).toBeInTheDocument();
    expect(screen.getByText("JSX is a syntax extension.")).toBeInTheDocument();
    const histories = vi
      .mocked(platformFetch)
      .mock.calls.filter(([path]) => String(path).includes("/attempts?"));
    // One lesson-wide read covers every quiz block instead of one per block.
    expect(histories).toHaveLength(1);
    expect(String(histories[0]?.[0])).toBe(
      "/enrollments/e1/attempts?lesson_id=l1&limit=100",
    );
  });

  it("completes a lesson with quiz, flashcard and reflection blocks", async () => {
    vi.mocked(platformFetch).mockImplementation(
      async (path: string, options?: PlatformFetchOptions) => {
        const base = path.split("?")[0];
        if (base === "/enrollments/e1/progress" && options?.method === "PUT") {
          const body = (options.body ?? {}) as Record<string, unknown>;
          const completed = Array.isArray(body.completed_block_ids)
            ? (body.completed_block_ids as string[])
            : [];
          return {
            completed_block_ids: completed,
            completed_lesson_ids: completed.length === 4 ? ["l1"] : [],
            progress_percent: completed.length === 4 ? 100 : 10,
            resume_lesson_id: "l1",
            practice_state: body.practice_state ?? {},
          } as never;
        }
        if (base === "/enrollments/e1/attempts" && options?.method === "POST") {
          return attempt as never;
        }
        if (base === "/enrollments/e1/notes/r1") {
          return {
            enrollment_id: "e1",
            block_id: "r1",
            text: "",
            reflection: "I learned JSX.",
            bookmarked: false,
            updated_at: "2026-04-30T10:00:00Z",
          } as never;
        }
        return baseRespond(path) as never;
      },
    );
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Reveal answer" }));
    fireEvent.click(screen.getByRole("button", { name: "Confident" }));
    expect(await screen.findByText("Flashcard confidence saved.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save private reflection" }));
    expect(await screen.findByText("Private reflection saved.")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Mark lesson read" })).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("radio", { name: "Syntax extension" }));
    fireEvent.click(screen.getByRole("button", { name: /Submit answer/ }));
    expect(await screen.findByText("Correct")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Mark lesson read" }));
    expect(await screen.findByText("4 of 4 blocks completed")).toBeInTheDocument();

    const progressCalls = vi
      .mocked(platformFetch)
      .mock.calls.filter(
        ([path, options]) =>
          String(path).endsWith("/progress") &&
          (options as { method?: string } | undefined)?.method === "PUT",
      );
    const last = progressCalls.at(-1)?.[1] as { body: { completed_block_ids: string[] } };
    expect(new Set(last.body.completed_block_ids)).toEqual(new Set(["b1", "q1", "f1", "r1"]));
  });

  it("completes a lesson when saving a reflection is the only action", async () => {
    vi.mocked(platformFetch).mockImplementation(
      async (path: string, options?: PlatformFetchOptions) => {
        const base = path.split("?")[0];
        if (base === "/enrollments/e1/lessons/l1") return reflectionOnlyReader as never;
        if (base === "/enrollments/e1/progress" && options?.method === "PUT") {
          const body = (options.body ?? {}) as Record<string, unknown>;
          const completed = Array.isArray(body.completed_block_ids)
            ? (body.completed_block_ids as string[])
            : [];
          return {
            completed_block_ids: completed,
            completed_lesson_ids: completed.length === 1 ? ["l1"] : [],
            progress_percent: completed.length === 1 ? 100 : 0,
            resume_lesson_id: "l1",
            practice_state: {},
          } as never;
        }
        if (base === "/enrollments/e1/notes/r1") {
          return {
            enrollment_id: "e1",
            block_id: "r1",
            text: "",
            reflection: "",
            bookmarked: false,
            updated_at: null,
          } as never;
        }
        return baseRespond(path) as never;
      },
    );
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Save private reflection" }));
    expect(await screen.findByText("Private reflection saved.")).toBeInTheDocument();
    expect(screen.getByText("1 of 1 blocks completed")).toBeInTheDocument();

    const progress = vi
      .mocked(platformFetch)
      .mock.calls.find(
        ([path, options]) =>
          String(path).endsWith("/progress") &&
          (options as { method?: string } | undefined)?.method === "PUT",
      );
    expect((progress?.[1] as { body: { completed_block_ids: string[] } }).body.completed_block_ids).toEqual([
      "r1",
    ]);
  });

  it("writes the reflection text in the note PUT body", async () => {
    vi.mocked(platformFetch).mockImplementation(
      async (path: string, options?: PlatformFetchOptions) => {
        const base = path.split("?")[0];
        if (base === "/enrollments/e1/notes/r1") {
          if (options?.method === "PUT") {
            const body = options.body as { reflection: string };
            return {
              enrollment_id: "e1",
              block_id: "r1",
              text: "",
              reflection: body.reflection,
              bookmarked: false,
              updated_at: "2026-04-30T10:00:00Z",
            } as never;
          }
          return {
            enrollment_id: "e1",
            block_id: "r1",
            text: "",
            reflection: "",
            bookmarked: false,
            updated_at: null,
          } as never;
        }
        return baseRespond(path) as never;
      },
    );
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);

    fireEvent.change(await screen.findByLabelText("What did you learn?"), {
      target: { value: "I learned JSX." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save private reflection" }));
    expect(await screen.findByText("Private reflection saved.")).toBeInTheDocument();

    const saved = vi
      .mocked(platformFetch)
      .mock.calls.find(
        ([path, options]) =>
          String(path).endsWith("/notes/r1") &&
          (options as { method?: string } | undefined)?.method === "PUT",
      );
    expect((saved?.[1] as { body: { reflection: string } }).body.reflection).toBe("I learned JSX.");
  });

  it("starts a learner_chat task from the AI Companion drawer without answers", async () => {
    vi.mocked(platformFetch).mockImplementation(
      async (path: string, options?: { method?: string; body?: unknown }) => {
        const base = path.split("?")[0];
        if (base === "/agent/tasks" && options?.method === "POST") return { id: "t1" } as never;
        if (base === "/agent/tasks/t1/events") {
          return {
            events: [
              { seq: 1, type: "content", payload: { text: "A hook lets state follow a component." } },
              { seq: 2, type: "done", payload: {} },
            ],
            next_seq: 2,
            done: true,
          } as never;
        }
        return baseRespond(path) as never;
      },
    );
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Tutor panel" }));
    const drawer = await screen.findByRole("dialog");
    const input = within(drawer).getByRole("textbox");
    fireEvent.change(input, { target: { value: "What is a hook?" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", keyCode: 13 });

    await waitFor(() =>
      expect(
        vi
          .mocked(platformFetch)
          .mock.calls.some(([path]) => String(path) === "/agent/tasks"),
      ).toBe(true),
    );
    const call = vi
      .mocked(platformFetch)
      .mock.calls.find(([path]) => String(path) === "/agent/tasks");
    expect(call?.[1]).toMatchObject({
      method: "POST",
      body: {
        task_type: "learner_chat",
        inputs: { message: "What is a hook?", enrollment_id: "e1", lesson_id: "l1" },
      },
    });
    const serialized = JSON.stringify((call?.[1] as { body: unknown }).body);
    expect(serialized).not.toContain("answer");
    expect(serialized).not.toContain("explanation");
    expect(await screen.findByText("A hook lets state follow a component.")).toBeInTheDocument();
  });

  it("shows loading and error states", async () => {
    vi.mocked(platformFetch).mockImplementation(() => new Promise(() => undefined) as never);
    const { unmount } = render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
    unmount();

    vi.mocked(platformFetch).mockImplementation(async () => {
      throw new Error("offline");
    });
    render(<LessonPlayer enrollmentId="e1" lessonId="l1" />);
    expect(await screen.findByText("Lesson could not be loaded.")).toBeInTheDocument();
  });
});
