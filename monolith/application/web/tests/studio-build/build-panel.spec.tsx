import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BuildingCoursePanel } from "@/shared/course-build/BuildingCoursePanel";
import { reduceCourseBuild, type BuildEventLike, type CourseBuildState } from "@/shared/course-build/buildEvents";
import type { CourseBuildController } from "@/shared/course-build/useCourseBuild";

/**
 * The English plural forms these specs exercise, copied from locales/en/app.json. The mock has no
 * resource bundle, so it resolves `key_one`/`key_other` here the way i18next resolves them in the
 * app: a test then reads the real pluralised copy ("1 lesson failed" / "2 lessons failed") and
 * proves the call site pluralises instead of hard-coding a count. `vi.hoisted` runs it before the
 * mock factory, which vitest lifts above the imports.
 */
const PLURAL_EN = vi.hoisted(() => ({
  "{{count}} failed_one": "{{count}} lesson failed",
  "{{count}} failed_other": "{{count}} lessons failed",
}) as Record<string, string>);

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => {
      const resolved =
        typeof values?.count === "number"
          ? PLURAL_EN[`${key}_${values.count === 1 ? "one" : "other"}`] ?? key
          : key;
      return values
        ? resolved.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values[name]))
        : resolved;
    },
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

/** The three-step summary: the landing's promise, told from this build's state and nothing else. */
describe("BuildingCoursePanel build steps", () => {
  // The summary is a next/dynamic chunk, so it mounts after the panel: each test awaits it.
  const steps = () => screen.findByRole("list", { name: "Build steps, each with its status" });
  const stepItems = async () => within(await steps()).getAllByRole("listitem");

  it("shows the outline as done and the lessons step in progress once the plan exists", async () => {
    const state = reduceCourseBuild([plan]);
    render(<BuildingCoursePanel controller={controller(state)} />);
    expect(await screen.findByRole("heading", { name: "Build steps" })).toBeTruthy();
    const items = await stepItems();
    // Outline and lessons are reached (lessons in progress); review has not started.
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText("Outline drafted")).toBeTruthy();
    expect(within(items[0]).getByText("Done")).toBeTruthy();
    expect(within(items[1]).getByText("Lessons and quizzes added")).toBeTruthy();
    expect(within(items[1]).getByText("In progress")).toBeTruthy();
    expect(screen.queryByText("Review and publish")).toBeNull();
  });

  it("keeps the lessons step in progress while some lessons are still writing", async () => {
    const state = reduceCourseBuild([
      plan,
      status(2, "course_build.lesson", { lesson_id: "l-1", module_id: "m-1", state: "done" }),
      status(3, "course_build.lesson", { lesson_id: "l-2", module_id: "m-1", state: "writing" }),
    ]);
    render(<BuildingCoursePanel controller={controller(state)} />);
    expect(within((await stepItems())[1]).getByText("In progress")).toBeTruthy();
    expect(screen.queryByText("Review and publish")).toBeNull();
  });

  it("reaches the review step, ready for the author, when every lesson is done", async () => {
    const state = reduceCourseBuild([
      plan,
      status(2, "course_build.lesson", { lesson_id: "l-1", module_id: "m-1", state: "done" }),
      status(3, "course_build.lesson", { lesson_id: "l-2", module_id: "m-1", state: "done" }),
      status(4, "course_build.done", { lessons_done: 2, lessons_failed: 0 }),
    ]);
    render(<BuildingCoursePanel controller={controller(state)} />);
    const items = await stepItems();
    expect(items).toHaveLength(3);
    expect(within(items[2]).getByText("Review and publish")).toBeTruthy();
    // Ready for review, never "published": the build never publishes.
    expect(within(items[2]).getByText("Ready for your review")).toBeTruthy();
    expect(screen.getByText("The draft is ready for you to review.")).toBeTruthy();
    expect(screen.queryByText(/published/i)).toBeNull();
  });

  it("never completes the lessons step when a lesson failed, and names it", async () => {
    const state = reduceCourseBuild([
      plan,
      status(2, "course_build.lesson", { lesson_id: "l-1", module_id: "m-1", state: "done" }),
      status(3, "course_build.lesson", { lesson_id: "l-2", module_id: "m-1", state: "failed", reason: "review_rejected" }),
      status(4, "course_build.done", { lessons_done: 1, lessons_failed: 1 }),
    ]);
    render(<BuildingCoursePanel controller={controller(state)} />);
    const lessonStep = (await stepItems())[1];
    expect(within(lessonStep).getByText("Stopped")).toBeTruthy();
    expect(within(lessonStep).queryByText("Done")).toBeNull();
    // The failure is named, not hidden.
    expect(within(lessonStep).getByText("1 lesson failed: Loops")).toBeTruthy();
    // The finished-with-a-failure build never reaches review.
    expect(screen.queryByText("Review and publish")).toBeNull();
  });

  it("pluralises the failure count", async () => {
    const state = reduceCourseBuild([
      plan,
      status(2, "course_build.lesson", { lesson_id: "l-1", module_id: "m-1", state: "failed", reason: "no_content" }),
      status(3, "course_build.lesson", { lesson_id: "l-2", module_id: "m-1", state: "failed", reason: "timed_out" }),
      status(4, "course_build.done", { lessons_done: 0, lessons_failed: 2 }),
    ]);
    render(<BuildingCoursePanel controller={controller(state)} />);
    expect(await screen.findByText("2 lessons failed: Variables, Loops")).toBeTruthy();
  });

  it("names at most three failed lessons and counts the rest", async () => {
    const state = reduceCourseBuild([
      status(1, "course_build.started", {
        course_id: COURSE,
        lesson_count: 5,
        concurrency: 1,
        plan: [
          { module_id: "m-1", module_title: "Basics", lesson_id: "l-1", title: "One" },
          { module_id: "m-1", module_title: "Basics", lesson_id: "l-2", title: "Two" },
          { module_id: "m-1", module_title: "Basics", lesson_id: "l-3", title: "Three" },
          { module_id: "m-1", module_title: "Basics", lesson_id: "l-4", title: "Four" },
          { module_id: "m-1", module_title: "Basics", lesson_id: "l-5", title: "Five" },
        ],
      }),
      ...[1, 2, 3, 4].map(index =>
        status(index + 1, "course_build.lesson", {
          lesson_id: `l-${index}`,
          module_id: "m-1",
          state: "failed",
          reason: "no_content",
        }),
      ),
      status(6, "course_build.done", { lessons_done: 1, lessons_failed: 4 }),
    ]);
    render(<BuildingCoursePanel controller={controller(state)} />);
    const lessonStep = (await stepItems())[1];
    // Three names, then the rest as a count: the summary stays one line.
    expect(within(lessonStep).getByText("4 lessons failed: One, Two, Three +1 more")).toBeTruthy();
    expect(within(lessonStep).queryByText(/Four/)).toBeNull();
  });

  it("shows only the steps a cancelled build reached", async () => {
    const state = reduceCourseBuild([
      plan,
      status(2, "course_build.lesson", { lesson_id: "l-1", module_id: "m-1", state: "done" }),
      status(3, "course_build.cancelled", { lessons_done: 1, lessons_failed: 0 }),
    ]);
    render(<BuildingCoursePanel controller={controller(state)} />);
    const items = await stepItems();
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText("Done")).toBeTruthy();
    expect(within(items[1]).getByText("Stopped")).toBeTruthy();
    expect(screen.queryByText("Review and publish")).toBeNull();
  });

  it("shows no step summary at all before the plan lands", async () => {
    render(<BuildingCoursePanel controller={controller(reduceCourseBuild([]))} />);
    // The summary is not rendered at all, so the lazy chunk never loads for it.
    expect(screen.queryByRole("heading", { name: "Build steps" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Build steps, each with its status" })).toBeNull();
  });
});
