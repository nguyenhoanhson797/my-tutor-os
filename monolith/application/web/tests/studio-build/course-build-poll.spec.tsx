import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCourseBuild } from "@/shared/course-build/useCourseBuild";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: api };
});

const COURSE = "22222222-2222-4222-8222-222222222222";
const TASK = "33333333-3333-4333-8333-333333333333";

const started = {
  seq: 1,
  type: "status",
  payload: {
    code: "course_build.started",
    text: "Building 1 lesson",
    course_id: COURSE,
    lesson_count: 1,
    concurrency: 1,
    plan: [{ module_id: "m1", module_title: "Basics", lesson_id: "l1", title: "One" }],
  },
};

const finished = {
  seq: 2,
  type: "status",
  payload: { code: "course_build.done", text: "Done", lessons_done: 1, lessons_failed: 0 },
};

async function flush(turns = 12) {
  await act(async () => {
    for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  api.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useCourseBuild polling", () => {
  it("polls only the event log once per tick, never the task view, and stops when done", async () => {
    api.mockImplementation(async (path: string) => {
      if (path.startsWith(`/agent/tasks/${TASK}/events`)) {
        const after = Number(new URL(path, "http://localhost").searchParams.get("after_seq"));
        if (after === 0) return { events: [started], next_seq: 1, done: false };
        if (after === 1) return { events: [finished], next_seq: 2, done: true };
        return { events: [], next_seq: after, done: false };
      }
      throw new Error(`Unexpected request: ${path}`);
    });

    const { result, unmount } = renderHook(() => useCourseBuild(COURSE, TASK));
    await flush();

    const afterFirstTick = api.mock.calls.map(([path]) => path as string);
    expect(afterFirstTick).toEqual([`/agent/tasks/${TASK}/events?after_seq=0`]);
    expect(afterFirstTick.some(path => path === `/agent/tasks/${TASK}`)).toBe(false);
    expect(result.current.loaded).toBe(true);
    expect(result.current.state.status).toBe("running");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await flush();

    const afterSecondTick = api.mock.calls.map(([path]) => path as string);
    expect(afterSecondTick).toEqual([
      `/agent/tasks/${TASK}/events?after_seq=0`,
      `/agent/tasks/${TASK}/events?after_seq=1`,
    ]);
    expect(result.current.state.status).toBe("done");
    expect(result.current.jobState).toBe("succeeded");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    await flush();
    expect(api).toHaveBeenCalledTimes(2);
    unmount();
  });
});
