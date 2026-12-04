import { describe, expect, it } from "vitest";

import {
  buildProgressPercent,
  reduceCourseBuild,
  type BuildEventLike,
} from "@/shared/course-build/buildEvents";

function started(seq: number, lessonIds: string[]): BuildEventLike {
  return {
    seq,
    type: "status",
    payload: {
      code: "course_build.started",
      course_id: "course-1",
      lesson_count: lessonIds.length,
      concurrency: 2,
      plan: lessonIds.map(lessonId => ({
        module_id: "module-1",
        module_title: "Basics",
        lesson_id: lessonId,
        title: lessonId,
        needs: ["writer"],
      })),
    },
  };
}

function lesson(seq: number, lessonId: string, state: "done" | "failed"): BuildEventLike {
  return {
    seq,
    type: "status",
    payload: {
      code: "course_build.lesson",
      lesson_id: lessonId,
      module_id: "module-1",
      state,
      ...(state === "failed" ? { reason: "provider_unavailable" } : { blocks: 1 }),
    },
  };
}

function done(seq: number, built: number, failed: number): BuildEventLike {
  return {
    seq,
    type: "status",
    payload: {
      code: "course_build.done",
      lessons_done: built,
      lessons_failed: failed,
      lessons_unreviewed: 0,
      lessons_changes_requested: 0,
    },
  };
}

describe("course build terminal state", () => {
  it("reads a build with no committed lesson as failed, not done", () => {
    const state = reduceCourseBuild([
      started(1, ["l1", "l2"]),
      lesson(2, "l1", "failed"),
      lesson(3, "l2", "failed"),
      done(4, 0, 2),
    ]);
    expect(state.status).toBe("failed");
    expect(state.doneCount).toBe(0);
    expect(state.failedCount).toBe(2);
    expect(buildProgressPercent(state)).toBe(0);
  });

  it("also reads an old log the same way, from its counts alone", () => {
    // A build recorded before the job learned to end failed: same event stream, no job state.
    const state = reduceCourseBuild([
      started(1, ["l1", "l2", "l3"]),
      lesson(2, "l1", "failed"),
      lesson(3, "l2", "failed"),
      lesson(4, "l3", "failed"),
      done(5, 0, 3),
    ]);
    expect(state.status).toBe("failed");
    expect(buildProgressPercent(state)).toBe(0);
  });

  it("keeps a partial build done, with its failures counted as failures", () => {
    const state = reduceCourseBuild([
      started(1, ["l1", "l2"]),
      lesson(2, "l1", "done"),
      lesson(3, "l2", "failed"),
      done(4, 1, 1),
    ]);
    expect(state.status).toBe("done");
    expect(state.doneCount).toBe(1);
    expect(state.failedCount).toBe(1);
    expect(buildProgressPercent(state)).toBe(50);
  });
});
