import { describe, expect, it } from "vitest";

import {
  buildProgressPercent,
  isBuildTerminal,
  planGrid,
  reduceCourseBuild,
  type BuildEventLike,
} from "@/shared/course-build/buildEvents";

const COURSE = "22222222-2222-4222-8222-222222222222";
const M1 = "m-1";
const M2 = "m-2";

function status(seq: number, code: string, payload: Record<string, unknown> = {}): BuildEventLike {
  return { seq, type: "status", payload: { code, text: code, ...payload } };
}

const started = status(1, "course_build.started", {
  course_id: COURSE,
  lesson_count: 3,
  concurrency: 3,
  plan: [
    { module_id: M1, module_title: "Basics", lesson_id: "l-1", title: "Variables", needs: ["writer", "quiz"] },
    { module_id: M1, module_title: "Basics", lesson_id: "l-2", title: "Loops", needs: ["writer", "quiz", "artifact"] },
    { module_id: M2, module_title: "Functions", lesson_id: "l-3", title: "Calls", needs: ["writer", "quiz"] },
  ],
});

describe("reduceCourseBuild", () => {
  it("builds the plan into modules in course order, all queued", () => {
    const state = reduceCourseBuild([started]);
    expect(state.status).toBe("running");
    expect(state.courseId).toBe(COURSE);
    expect(state.lessonCount).toBe(3);
    expect(state.concurrency).toBe(3);
    expect(planGrid(state).map(module => [module.title, module.lessons.map(l => l.state)])).toEqual([
      ["Basics", ["queued", "queued"]],
      ["Functions", ["queued"]],
    ]);
    expect(state.lessons["l-2"].needs).toEqual(["writer", "quiz", "artifact"]);
  });

  it("moves a lesson through its states and counts the committed ones", () => {
    const state = reduceCourseBuild([
      started,
      status(2, "course_build.lesson", { lesson_id: "l-1", module_id: M1, state: "writing" }),
      status(3, "course_build.lesson", { lesson_id: "l-1", module_id: M1, state: "authoring_quiz" }),
      status(4, "course_build.lesson", { lesson_id: "l-1", module_id: M1, state: "done", blocks: 6 }),
      status(5, "course_build.lesson", { lesson_id: "l-2", module_id: M1, state: "failed", reason: "review_rejected" }),
    ]);
    expect(state.lessons["l-1"]).toMatchObject({ state: "done", blocks: 6, reason: null });
    expect(state.lessons["l-2"]).toMatchObject({ state: "failed", reason: "review_rejected" });
    expect(state.doneCount).toBe(1);
    expect(state.failedCount).toBe(1);
    // Failed lessons are not progress: 1 of 3 built is a third, not two thirds.
    expect(buildProgressPercent(state)).toBe(33);
  });

  it("reads a build whose every lesson failed as 0 percent and failed", () => {
    const state = reduceCourseBuild([
      started,
      status(2, "course_build.lesson", { lesson_id: "l-1", module_id: M1, state: "failed", reason: "provider_unavailable" }),
      status(3, "course_build.lesson", { lesson_id: "l-2", module_id: M1, state: "failed", reason: "provider_unavailable" }),
      status(4, "course_build.lesson", { lesson_id: "l-3", module_id: M2, state: "failed", reason: "provider_unavailable" }),
      status(5, "course_build.done", { lessons_done: 0, lessons_failed: 3 }),
    ]);
    expect(state.doneCount).toBe(0);
    expect(state.failedCount).toBe(3);
    expect(state.status).toBe("failed");
    expect(buildProgressPercent(state)).toBe(0);
  });

  it("keeps the newest agent activity and clears it when the agent goes idle", () => {
    const working = reduceCourseBuild([
      started,
      status(2, "course_build.agent", { agent: "lesson-writer", lesson_id: "l-1", state: "working", text: "writing" }),
    ]);
    expect(working.agents["lesson-writer"]).toEqual({ state: "working", lessonId: "l-1", text: "writing" });
    expect(working.agents.orchestrator.state).toBe("idle");

    const idle = reduceCourseBuild([
      started,
      status(2, "course_build.agent", { agent: "lesson-writer", lesson_id: "l-1", state: "working" }),
      status(3, "course_build.agent", { agent: "lesson-writer", state: "done" }),
    ]);
    expect(idle.agents["lesson-writer"]).toEqual({ state: "idle", lessonId: null, text: "" });
  });

  it("reads tokens and cost from the usage event", () => {
    const state = reduceCourseBuild([
      started,
      status(2, "course_build.usage", { tokens: 42000, cost_usd: 0.1234567, lessons_done: 1, lessons_total: 3 }),
    ]);
    expect(state.usage).toEqual({ tokens: 42000, costUsd: 0.1234567, lessonsDone: 1, lessonsTotal: 3 });
  });

  it("ends as done or cancelled, and a job error is a failure with its code", () => {
    expect(reduceCourseBuild([started, status(9, "course_build.done", { lessons_done: 3, lessons_failed: 0 })]).status).toBe("done");
    expect(reduceCourseBuild([started, status(9, "course_build.cancelled", {})]).status).toBe("cancelled");
    const errored = reduceCourseBuild([{ seq: 2, type: "error", payload: { code: "provider_unavailable" } }]);
    expect(errored).toMatchObject({ status: "failed", errorCode: "provider_unavailable" });
  });

  it("folds events in seq order whatever order they arrive in", () => {
    const shuffled = [
      status(3, "course_build.lesson", { lesson_id: "l-1", module_id: M1, state: "done", blocks: 2 }),
      started,
      status(2, "course_build.lesson", { lesson_id: "l-1", module_id: M1, state: "writing" }),
    ];
    expect(reduceCourseBuild(shuffled).lessons["l-1"].state).toBe("done");
  });

  it("ignores events that are not the build's, and unknown build codes", () => {
    const state = reduceCourseBuild([
      started,
      status(2, "todo_updated", { text: "Plan" }),
      status(3, "course_build.future_thing", {}),
      { seq: 4, type: "content", payload: { text: "hello" } },
      status(5, "course_build.lesson", { lesson_id: "l-1", module_id: M1, state: "exploding" }),
    ]);
    expect(state.lessons["l-1"].state).toBe("queued");
    expect(state.status).toBe("running");
  });

  it("treats a lesson the plan did not name as its own, under its module", () => {
    const state = reduceCourseBuild([
      started,
      status(2, "course_build.lesson", { lesson_id: "l-9", module_id: M2, state: "writing" }),
    ]);
    expect(planGrid(state).find(module => module.moduleId === M2)?.lessons.map(l => l.lessonId)).toEqual(["l-3", "l-9"]);
  });

  it("knows which states are terminal", () => {
    expect(isBuildTerminal("running")).toBe(false);
    expect(isBuildTerminal("idle")).toBe(false);
    expect(isBuildTerminal("done")).toBe(true);
    expect(isBuildTerminal("cancelled")).toBe(true);
    expect(isBuildTerminal("failed")).toBe(true);
  });
});
