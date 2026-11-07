import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlatformApiError, platformFetch } from "@/features/platform/api";
import { useLearnerChat } from "@/features/learner-home/useLearnerChat";
import { LessonSessionProvider, useLesson } from "@/features/player/useLessonSession";
import { useLessonSettings } from "@/features/tutor/useLessonSettings";
import { useLessonThread } from "@/features/tutor/useLessonThread";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/features/platform/api", async () => {
  const actual = await vi.importActual<typeof import("@/features/platform/api")>(
    "@/features/platform/api",
  );
  return { ...actual, platformFetch: vi.fn() };
});

type Call = { path: string; options?: { method?: string; body?: unknown } };

const blocks = [
  { id: "h1", type: "heading", schemaVersion: 1, data: { text: "Angles", level: 2 } },
  { id: "t1", type: "rich_text", schemaVersion: 1, data: { markdown: "Two angles." } },
  { id: "q1", type: "quiz.true_false", schemaVersion: 1, data: { prompt: "True?" } },
  { id: "t2", type: "rich_text", schemaVersion: 1, data: { markdown: "More." } },
];

const release = {
  id: "rel1",
  course_id: "c1",
  title: "Geometry",
  description: "",
  release_number: 1,
  content_hash: "h",
  published_at: "2026-04-01T00:00:00Z",
  modules: [
    { id: "m1", title: "Angles", position: 1, lessons: [{ id: "l1", title: "Angles", position: 1, blocks }] },
  ],
};

const reader = {
  enrollment_id: "e1",
  release_id: "rel1",
  lesson: { id: "l1", title: "Angles", position: 1, blocks },
  asset_refs: [],
  progress: { completed_block_ids: ["h1"], resume_block_id: "t1", practice_state: {} },
  assessment_policy: { max_attempts: 2, feedback: "immediate" },
};

const calls: Call[] = [];

function respond(path: string, options?: Call["options"]): unknown {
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
      progress_percent: 10,
    };
  }
  if (base === "/releases/rel1") return release;
  if (base === "/enrollments/e1/lessons/l1") return reader;
  if (base === "/enrollments/e1/attempts") return { items: [], next_cursor: null };
  if (base === "/enrollments/e1/progress" && options?.method === "PUT") {
    const body = (options.body ?? {}) as { completed_block_ids?: string[] };
    return {
      completed_block_ids: body.completed_block_ids ?? [],
      completed_lesson_ids: [],
      progress_percent: 20,
      resume_lesson_id: "l1",
      practice_state: {},
    };
  }
  if (base === "/agent/status") return { available: true, reason: null, model: "test" };
  return {};
}

function mockFetch(handler: (path: string, options?: Call["options"]) => unknown = respond) {
  vi.mocked(platformFetch).mockImplementation(async (path: string, options?: Call["options"]) => {
    calls.push({ path, options });
    return (await handler(path, options)) as never;
  });
}

beforeEach(() => {
  calls.length = 0;
  mockFetch();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function sessionWrapper({ children }: { children: ReactNode }) {
  return (
    <LessonSessionProvider enrollmentId="e1" lessonId="l1">
      {children}
    </LessonSessionProvider>
  );
}

describe("advanceTo", () => {
  it("records the viewable blocks up to the block, resumes there, and writes once", async () => {
    const { result } = renderHook(() => useLesson(), { wrapper: sessionWrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.advanceTo("t2");
    });

    const writes = calls.filter(call => call.path === "/enrollments/e1/progress");
    expect(writes).toHaveLength(1);
    expect(writes[0].options?.method).toBe("PUT");
    const body = writes[0].options?.body as {
      completed_block_ids: string[];
      resume_block_id: string;
      lesson_id: string;
    };
    expect(body.lesson_id).toBe("l1");
    expect([...body.completed_block_ids].sort()).toEqual(["h1", "t1", "t2"]);
    expect(body.resume_block_id).toBe("t2");
    expect(result.current.completedIds).not.toContain("q1");
  });

  it("makes the reader's resume block follow the step, so a remount of the thread starts there", async () => {
    const { result } = renderHook(() => useLesson(), { wrapper: sessionWrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.data?.progress.resume_block_id).toBe("t1");

    await act(async () => {
      await result.current.advanceTo("t2");
    });

    expect(result.current.data?.progress.resume_block_id).toBe("t2");
  });

  it("does nothing for a block the lesson does not have", async () => {
    const { result } = renderHook(() => useLesson(), { wrapper: sessionWrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.advanceTo("missing");
    });

    expect(calls.some(call => call.path === "/enrollments/e1/progress")).toBe(false);
  });
});

describe("useLearnerChat turns", () => {
  const taskStart = () => calls.find(call => call.path === "/agent/tasks");

  function tutorTask(path: string, options?: Call["options"]): unknown {
    if (path === "/agent/tasks" && options?.method === "POST") return { id: "task1" };
    if (path.startsWith("/agent/tasks/task1/events")) {
      return {
        events: [{ seq: 1, type: "content", payload: { text: "Try thinking of it as 90." } }],
        next_seq: 2,
        done: true,
      };
    }
    return {};
  }

  it("sends the block and the turn kind it was given instead of the context block", async () => {
    mockFetch(tutorTask);
    const { result } = renderHook(() =>
      useLearnerChat({ enrollmentId: "e1", lessonId: "l1", blockId: "t1" }),
    );

    await act(async () => {
      await result.current.send("I got that wrong.", { blockId: "q1", turn: "adapt" });
    });

    const inputs = (taskStart()?.options?.body as { inputs: Record<string, unknown> }).inputs;
    expect(inputs.block_ids).toEqual(["q1"]);
    expect(inputs.turn).toBe("adapt");
    expect(inputs.lesson_id).toBe("l1");
  });

  it("uses the context block and no turn kind by default, and no block when told so", async () => {
    mockFetch(tutorTask);
    const { result } = renderHook(() =>
      useLearnerChat({ enrollmentId: "e1", lessonId: "l1", blockId: "t1" }),
    );

    await act(async () => {
      await result.current.send("Why?");
    });
    const first = (taskStart()?.options?.body as { inputs: Record<string, unknown> }).inputs;
    expect(first.block_ids).toEqual(["t1"]);
    expect("turn" in first).toBe(false);

    calls.length = 0;
    await act(async () => {
      await result.current.send("Hello", { blockId: null });
    });
    const second = (taskStart()?.options?.body as { inputs: Record<string, unknown> }).inputs;
    expect("block_ids" in second).toBe(false);
  });

  it("reports a settled turn once, ok after an answer", async () => {
    mockFetch(tutorTask);
    const onSettled = vi.fn();
    const { result } = renderHook(() =>
      useLearnerChat({ enrollmentId: "e1", lessonId: "l1", onSettled }),
    );

    await act(async () => {
      await result.current.send("Why?");
    });

    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith({ ok: true });
    expect(result.current.messages.at(-1)?.content).toBe("Try thinking of it as 90.");
  });

  it("reports a failed start once, not ok", async () => {
    mockFetch((path, options) => {
      if (path === "/agent/tasks" && options?.method === "POST") {
        throw new PlatformApiError(500, { code: "internal_error", message: "boom" } as never);
      }
      return {};
    });
    const onSettled = vi.fn();
    const { result } = renderHook(() =>
      useLearnerChat({ enrollmentId: "e1", lessonId: "l1", onSettled }),
    );

    await act(async () => {
      await result.current.send("Why?");
    });

    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith({ ok: false });
    expect(result.current.error).toBe("The tutor could not answer. Please retry.");
  });

  it("reports a finished task with no answer as not ok", async () => {
    mockFetch((path, options) => {
      if (path === "/agent/tasks" && options?.method === "POST") return { id: "task1" };
      if (path.startsWith("/agent/tasks/task1/events")) return { events: [], next_seq: 1, done: true };
      if (path === "/agent/tasks/task1") return { state: "failed", output: null, error_code: "x" };
      return {};
    });
    const onSettled = vi.fn();
    const { result } = renderHook(() =>
      useLearnerChat({ enrollmentId: "e1", lessonId: "l1", onSettled }),
    );

    await act(async () => {
      await result.current.send("Why?");
    });

    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith({ ok: false });
  });

  it("lets the lesson session pass the end of a turn to the thread", async () => {
    mockFetch((path, options) =>
      path.startsWith("/agent/tasks") ? tutorTask(path, options) : respond(path, options),
    );
    const handler = vi.fn();
    const { result } = renderHook(() => useLesson(), { wrapper: sessionWrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.onTurnSettled(handler));

    await act(async () => {
      await result.current.chat.send("Why?");
    });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ ok: true });
  });
});

describe("useLessonThread", () => {
  const stored = {
    conversation_id: "c1",
    turns: [
      {
        task_id: "k1",
        anchor_block_id: "t1",
        message: "Why?",
        reply: "Because.",
        remembered: [{ category: "preferences", text: "Prefers examples" }],
        turn: "chat",
        created_at: "2026-11-07T10:00:00Z",
      },
      {
        task_id: "k2",
        anchor_block_id: null,
        message: "Help",
        reply: "Look again.",
        remembered: [],
        turn: "adapt",
        created_at: "2026-11-07T10:05:00Z",
      },
    ],
  };

  it("maps the stored turns and reads again on refresh", async () => {
    let reads = 0;
    mockFetch(path => {
      if (path === "/agent/lesson-threads/e1/l1") {
        reads += 1;
        return reads === 1 ? stored : { ...stored, turns: stored.turns.slice(0, 1) };
      }
      return {};
    });
    const { result } = renderHook(() => useLessonThread("e1", "l1"));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));

    expect(result.current.turns).toEqual([
      {
        taskId: "k1",
        anchorBlockId: "t1",
        message: "Why?",
        reply: "Because.",
        remembered: [{ category: "preferences", text: "Prefers examples" }],
        turn: "chat",
        createdAt: "2026-11-07T10:00:00Z",
      },
      {
        taskId: "k2",
        anchorBlockId: null,
        message: "Help",
        reply: "Look again.",
        remembered: [],
        turn: "adapt",
        createdAt: "2026-11-07T10:05:00Z",
      },
    ]);

    let refreshed = false;
    await act(async () => {
      refreshed = await result.current.refresh();
    });
    expect(refreshed).toBe(true);
    expect(result.current.turns).toHaveLength(1);
  });

  it("is an error when the first read fails, and keeps the turns when a later read fails", async () => {
    let fail = true;
    mockFetch(path => {
      if (path !== "/agent/lesson-threads/e1/l1") return {};
      if (fail) throw new Error("down");
      return stored;
    });
    const { result } = renderHook(() => useLessonThread("e1", "l1"));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.turns).toEqual([]);

    fail = false;
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.status).toBe("ready");
    expect(result.current.turns).toHaveLength(2);

    fail = true;
    let refreshed = true;
    await act(async () => {
      refreshed = await result.current.refresh();
    });
    expect(refreshed).toBe(false);
    expect(result.current.status).toBe("ready");
    expect(result.current.turns).toHaveLength(2);
  });
});

describe("useLessonSettings", () => {
  it("reads defaults from an empty or malformed payload", async () => {
    mockFetch(() => ({ view: "sideways", lead: 3 }));
    const { result } = renderHook(() => useLessonSettings());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.view).toBe("lesson");
    expect(result.current.lead).toBe("kick_off_each_lesson");
  });

  it("reads the saved view and lead", async () => {
    mockFetch(() => ({ view: "tutor", lead: "only_when_asked" }));
    const { result } = renderHook(() => useLessonSettings());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.view).toBe("tutor");
    expect(result.current.lead).toBe("only_when_asked");
  });

  it("keeps the defaults and reports an error when the read fails", async () => {
    mockFetch(() => {
      throw new Error("down");
    });
    const { result } = renderHook(() => useLessonSettings());
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.view).toBe("lesson");
  });

  it("saves with PUT, showing the change at once", async () => {
    let release: (value: unknown) => void = () => {};
    mockFetch((_path, options) =>
      options?.method === "PUT"
        ? new Promise(resolve => {
            release = resolve;
          })
        : { view: "lesson", lead: "kick_off_each_lesson" },
    );
    const { result } = renderHook(() => useLessonSettings());
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let saving: Promise<void> = Promise.resolve();
    act(() => {
      saving = result.current.save({ view: "tutor" });
    });
    expect(result.current.view).toBe("tutor");
    const put = calls.find(call => call.options?.method === "PUT");
    expect(put?.path).toBe("/lesson-settings");
    expect(put?.options?.body).toEqual({ view: "tutor" });

    await act(async () => {
      release({ view: "tutor", lead: "kick_off_each_lesson" });
      await saving;
    });
    expect(result.current.view).toBe("tutor");
    expect(result.current.saveFailed).toBe(false);
  });

  it("rolls back when the save fails", async () => {
    mockFetch((_path, options) => {
      if (options?.method === "PUT") {
        throw new PlatformApiError(500, { code: "internal_error", message: "boom" } as never);
      }
      return { view: "lesson", lead: "kick_off_each_lesson" };
    });
    const { result } = renderHook(() => useLessonSettings());
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.save({ lead: "only_when_asked" });
    });

    expect(result.current.lead).toBe("kick_off_each_lesson");
    expect(result.current.saveFailed).toBe(true);
  });
});
