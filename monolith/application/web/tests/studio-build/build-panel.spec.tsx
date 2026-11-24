import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuildingCoursePanel } from "@/features/studio/course-build/BuildingCoursePanel";
import { reduceCourseBuild, type BuildEventLike, type CourseBuildState } from "@/features/studio/course-build/buildEvents";
import type { CourseBuildController } from "@/features/studio/course-build/useCourseBuild";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values[name])) : key,
    i18n: { language: "en" },
  }),
}));

const COURSE = "22222222-2222-4222-8222-222222222222";

function status(seq: number, code: string, payload: Record<string, unknown> = {}): BuildEventLike {
  return { seq, type: "status", payload: { code, text: code, ...payload } };
}

const plan = status(1, "course_build.started", {
  course_id: COURSE,
  lesson_count: 2,
  concurrency: 3,
  plan: [
    { module_id: "m-1", module_title: "Basics", lesson_id: "l-1", title: "Variables", needs: ["writer", "quiz"] },
    { module_id: "m-1", module_title: "Basics", lesson_id: "l-2", title: "Loops", needs: ["writer", "quiz"] },
  ],
});

function controller(state: CourseBuildState, overrides: Partial<CourseBuildController> = {}): CourseBuildController {
  return {
    state,
    taskId: "task-1",
    jobState: null,
    loaded: true,
    unavailable: false,
    busy: false,
    cancel: vi.fn(async () => undefined),
    retry: vi.fn(async () => undefined),
    ...overrides,
  };
}

afterEach(() => cleanup());

describe("BuildingCoursePanel", () => {
  it("shows the agents and every planned lesson with its live state", () => {
    const state = reduceCourseBuild([
      plan,
      status(2, "course_build.lesson", { lesson_id: "l-1", module_id: "m-1", state: "writing" }),
      status(3, "course_build.agent", { agent: "lesson-writer", lesson_id: "l-1", state: "working", text: "writing" }),
    ]);
    render(<BuildingCoursePanel controller={controller(state)} />);
    expect(screen.getByRole("heading", { name: "Building your course" })).toBeTruthy();
    expect(screen.getByText("Orchestrator")).toBeTruthy();
    expect(screen.getByText("Writer")).toBeTruthy();
    expect(screen.getByText("Working on Variables")).toBeTruthy();
    expect(screen.getByLabelText("Variables: Writing")).toBeTruthy();
    expect(screen.getByLabelText("Loops: Queued")).toBeTruthy();
    expect(screen.getByText("0 of 2 lessons finished")).toBeTruthy();
  });

  it("offers cancel while the build runs, and retry once lessons failed", async () => {
    const running = reduceCourseBuild([plan]);
    const cancel = vi.fn(async () => undefined);
    const { unmount } = render(<BuildingCoursePanel controller={controller(running, { cancel })} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel build" }));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Retry failed lessons" })).toBeNull();
    unmount();

    const failed = reduceCourseBuild([
      plan,
      status(2, "course_build.lesson", { lesson_id: "l-1", module_id: "m-1", state: "failed", reason: "review_rejected" }),
      status(3, "course_build.done", { lessons_done: 1, lessons_failed: 1 }),
    ]);
    const retry = vi.fn(async () => undefined);
    render(<BuildingCoursePanel controller={controller(failed, { retry })} />);
    expect(screen.queryByRole("button", { name: "Cancel build" })).toBeNull();
    expect(screen.getByText("Review rejected it")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Retry failed lessons" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("says plainly when the build could not run, and when progress is reconnecting", () => {
    const errored = reduceCourseBuild([{ seq: 1, type: "error", payload: { code: "provider_unavailable" } }]);
    render(<BuildingCoursePanel controller={controller(errored, { unavailable: true })} />);
    expect(screen.getByText("The build could not run")).toBeTruthy();
    expect(screen.getByText("Progress is reconnecting. The build keeps running.")).toBeTruthy();
  });

  it("shows tokens and cost from the usage event", () => {
    const state = reduceCourseBuild([
      plan,
      status(2, "course_build.usage", { tokens: 1234, cost_usd: 0.5, lessons_done: 0, lessons_total: 2 }),
    ]);
    render(<BuildingCoursePanel controller={controller(state)} />);
    expect(screen.getByText("1234 tokens")).toBeTruthy();
    expect(screen.getByText("Cost $0.50")).toBeTruthy();
  });

  it("the chat variant keeps the summary and leaves the lesson grid to the builder", () => {
    const state = reduceCourseBuild([plan]);
    render(<BuildingCoursePanel controller={controller(state)} variant="chat" />);
    expect(screen.queryByLabelText("Lessons")).toBeNull();
    expect(screen.getByLabelText("Build progress")).toBeTruthy();
  });

  it("the pending state before the first event reads as queued, not as an error", () => {
    const state = reduceCourseBuild([]);
    render(<BuildingCoursePanel controller={controller(state)} />);
    expect(screen.getByText("Planning the lessons")).toBeTruthy();
    expect(screen.queryByText("The build could not run")).toBeNull();
  });
});
