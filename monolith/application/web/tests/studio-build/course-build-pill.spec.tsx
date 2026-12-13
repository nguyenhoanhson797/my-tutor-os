import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CourseBuildStrip, courseBuildPillState } from "@/features/studio/course-build/CourseBuildStrip";
import { reduceCourseBuild, type BuildEventLike } from "@/shared/course-build/buildEvents";

/**
 * The English plural/interpolation forms these specs exercise, resolved the way
 * i18next resolves them in the app (see build-panel.spec.tsx): a test reads the
 * real copy ("1 lesson failed", "50%") and proves the call site pluralises.
 */
const PLURAL_EN = vi.hoisted(
  () =>
    ({
      "{{count}} failed_one": "{{count}} lesson failed",
      "{{count}} failed_other": "{{count}} lessons failed",
    }) as Record<string, string>,
);

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => {
      const resolved =
        typeof values?.count === "number"
          ? (PLURAL_EN[`${key}_${values.count === 1 ? "one" : "other"}`] ?? key)
          : key;
      return values
        ? resolved.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values[name]))
        : resolved;
    },
    i18n: { language: "en" },
  }),
}));

const api = vi.hoisted(() => vi.fn());
const openActivity = vi.hoisted(() => vi.fn());

vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: api,
}));

vi.mock("@/shared/agent-activity/AgentActivityProvider", () => ({
  useOptionalAgentActivity: () => ({
    openActivity,
    closeActivity: vi.fn(),
    request: null,
    adapter: undefined,
  }),
}));

const COURSE = "22222222-2222-4222-8222-222222222222";
const TASK = "33333333-3333-4333-8333-333333333333";

function status(seq: number, code: string, payload: Record<string, unknown> = {}): BuildEventLike {
  return { seq, type: "status", payload: { code, text: code, ...payload } };
}

const PLAN = status(1, "course_build.started", {
  course_id: COURSE,
  lesson_count: 2,
  concurrency: 2,
  plan: [
    { module_id: "m-1", module_title: "Basics", lesson_id: "l-1", title: "Variables" },
    { module_id: "m-1", module_title: "Basics", lesson_id: "l-2", title: "Loops" },
  ],
});

const LESSON_DONE = status(2, "course_build.lesson", {
  lesson_id: "l-1",
  module_id: "m-1",
  state: "done",
  blocks: 3,
});
const LESSON_FAILED = status(3, "course_build.lesson", {
  lesson_id: "l-2",
  module_id: "m-1",
  state: "failed",
  reason: "review_rejected",
});

/** The latest-build lookup, the task view and the event log, as the server answers them. */
function serveBuild(events: BuildEventLike[], taskState = "running") {
  api.mockImplementation(async (path: string) => {
    if (path === `/agent/courses/${COURSE}/build`) return { build: { id: TASK } };
    if (path === `/agent/tasks/${TASK}`) return { id: TASK, state: taskState };
    if (path.startsWith(`/agent/tasks/${TASK}/events`)) {
      return { events, next_seq: events.length + 1, done: true };
    }
    throw new Error(`Unexpected path ${path}`);
  });
}

beforeEach(() => {
  api.mockReset();
  openActivity.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("courseBuildPillState", () => {
  it("reads queued before the plan, running with the folded percent, and done at the end", () => {
    expect(courseBuildPillState(reduceCourseBuild([]))).toEqual({
      kind: "queued",
      percent: 0,
      failedCount: 0,
    });
    expect(courseBuildPillState(reduceCourseBuild([PLAN, LESSON_DONE]))).toMatchObject({
      kind: "running",
      percent: 50,
    });
    expect(
      courseBuildPillState(
        reduceCourseBuild([
          PLAN,
          LESSON_DONE,
          status(3, "course_build.lesson", { lesson_id: "l-2", module_id: "m-1", state: "done" }),
          status(4, "course_build.done", { lessons_done: 2, lessons_failed: 0 }),
        ]),
      ),
    ).toMatchObject({ kind: "done", percent: 100 });
  });

  it("reads a terminal build with failed lessons as the failed pill, in the same run", () => {
    const state = reduceCourseBuild([
      PLAN,
      LESSON_DONE,
      LESSON_FAILED,
      status(4, "course_build.done", { lessons_done: 1, lessons_failed: 1 }),
    ]);
    // A partial build's fold status is `done`; the pill still names its failure.
    expect(state.status).toBe("done");
    expect(courseBuildPillState(state)).toEqual({ kind: "failed", percent: 50, failedCount: 1 });
  });
});

describe("the builder build pill", () => {
  it("shows Building with its percent, and opens the drawer pre-filtered to the build task", async () => {
    serveBuild([PLAN, LESSON_DONE]);
    render(<CourseBuildStrip courseId={COURSE} />);

    const pill = await screen.findByRole("button", {
      name: "Open build activity: Building, 50%",
    });
    expect(pill).toHaveAttribute("aria-expanded", "false");
    expect(pill).toHaveAttribute("aria-haspopup", "dialog");
    // No detailed expansion and no progress bar: the pill replaced both.
    expect(screen.queryByRole("button", { name: "Show details" })).toBeNull();
    expect(screen.queryByText("Building your course")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();

    // Keyboard activation on the focused pill opens the same drawer.
    pill.focus();
    await userEvent.keyboard("{Enter}");
    expect(openActivity).toHaveBeenCalledWith({
      scope: "task",
      id: TASK,
      mode: "build",
      preset: "build",
    });
  });

  it("shows Built once every lesson is done", async () => {
    serveBuild(
      [
        PLAN,
        LESSON_DONE,
        status(3, "course_build.lesson", { lesson_id: "l-2", module_id: "m-1", state: "done" }),
        status(4, "course_build.done", { lessons_done: 2, lessons_failed: 0 }),
      ],
      "succeeded",
    );
    render(<CourseBuildStrip courseId={COURSE} />);
    expect(
      await screen.findByRole("button", { name: "Open build activity: Built, 100%" }),
    ).toBeTruthy();
  });

  it("shows the failed count for a finished build with failures, opening that same run", async () => {
    serveBuild(
      [
        PLAN,
        LESSON_DONE,
        LESSON_FAILED,
        status(4, "course_build.done", { lessons_done: 1, lessons_failed: 1 }),
      ],
      "succeeded",
    );
    render(<CourseBuildStrip courseId={COURSE} />);
    const pill = await screen.findByRole("button", {
      name: "Open build activity: 1 lesson failed, 50%",
    });
    expect(pill.textContent).toContain("1 lesson failed");
    // The failed lesson stays visible as an event of this run: the pill opens
    // the drawer on this task, not a rewritten history.
    await userEvent.click(pill);
    expect(openActivity).toHaveBeenCalledWith({
      scope: "task",
      id: TASK,
      mode: "build",
      preset: "build",
    });
  });

  it("shows Queued with 0% before the first build event lands", async () => {
    serveBuild([], "queued");
    render(<CourseBuildStrip courseId={COURSE} />);
    expect(
      await screen.findByRole("button", { name: "Open build activity: Queued, 0%" }),
    ).toBeTruthy();
  });

  it("renders nothing when the course has never been built", async () => {
    api.mockImplementation(async (path: string) => {
      if (path === `/agent/courses/${COURSE}/build`) return { build: null };
      throw new Error(`Unexpected path ${path}`);
    });
    render(<CourseBuildStrip courseId={COURSE} />);
    // The latest-build read resolves, then the strip stays out of the builder.
    await waitFor(() => expect(api).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.queryByRole("button", { name: /Open build activity/ })).toBeNull();
  });
});
