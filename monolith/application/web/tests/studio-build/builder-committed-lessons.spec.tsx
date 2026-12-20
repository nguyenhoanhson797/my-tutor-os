import "../studio/setup";
import { App } from "antd";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { StudioCourseShell } from "@/features/studio/StudioCourseShell";
import { BuilderTab } from "@/features/studio/tabs/BuilderTab";
import { contentOf, lesson, module } from "../studio/helpers";
import { stubViewport } from "../studio/lazy-canvas";
import { applyOps, type CourseContent, type DraftOp } from "@/features/studio/draft/applyOps";
import type { BuildEventLike } from "@/shared/course-build/buildEvents";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: api,
}));

vi.mock("@/features/platform/ui-context", () => ({
  useUiContext: () => ({
    context: { capabilities: { publish: true, agent: { available: false } } },
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/create/courses/course/builder",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const COURSE = "course";
const TASK = "task-1";
const MODULE = "10000000-0000-4000-8000-000000000001";
const LESSON = "20000000-0000-4000-8000-000000000001";

/** The lesson as the builder loaded it: planned, committed, still empty. */
function plannedLesson(): CourseContent {
  return contentOf([module(MODULE, "Getting started", 0, [lesson(LESSON, "First steps", 0)])]);
}

/** The same lesson once the build committed it: the blocks the preview already showed. */
function committedLesson(): CourseContent {
  return contentOf([
    module(MODULE, "Getting started", 0, [
      lesson(LESSON, "First steps", 0, [
        {
          id: "30000000-0000-4000-8000-000000000001",
          type: "heading",
          schemaVersion: 1,
          data: { text: "What a component is", level: 2 },
          visibility: "learner",
        },
        {
          id: "30000000-0000-4000-8000-000000000002",
          type: "rich_text",
          schemaVersion: 1,
          data: { markdown: "A component is a function that returns markup." },
          visibility: "learner",
        },
      ]),
    ]),
  ]);
}

function draftResponse(revision: number, content: CourseContent) {
  return { id: COURSE, tenant_id: "tenant", revision, ...structuredClone(content) };
}

function status(seq: number, code: string, payload: Record<string, unknown> = {}): BuildEventLike {
  return { seq, type: "status", payload: { code, text: code, ...payload } };
}

const started = status(1, "course_build.started", {
  course_id: COURSE,
  lesson_count: 1,
  concurrency: 1,
  plan: [
    { module_id: MODULE, module_title: "Getting started", lesson_id: LESSON, title: "First steps" },
  ],
});
const writing = status(2, "course_build.lesson", {
  lesson_id: LESSON,
  module_id: MODULE,
  state: "writing",
});
// The event the bug ignored: this lesson's blocks are committed long before the
// whole build says done.
const done = status(3, "course_build.lesson", {
  lesson_id: LESSON,
  module_id: MODULE,
  state: "done",
  blocks: 2,
  reviewed: false,
});

async function flushAsync(turns = 12) {
  await act(async () => {
    for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await flushAsync();
}

/**
 * The builder tab, its workspace and the bar controls are next/dynamic chunks
 * (item 474 PR-B). These tests run on fake timers, so testing-library's waitFor
 * never polls; flush the dynamic imports with vi's async timer advance instead
 * (the chunk modules are warmed in beforeAll, so they resolve in microtasks).
 */
async function settleBuilder() {
  for (let turn = 0; turn < 12; turn += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
      await Promise.resolve();
    });
    if (document.querySelector('[aria-label="Block canvas"]')) break;
  }
}

function mountBuilder() {
  return render(
    <App>
      <StudioCourseShell courseId={COURSE}>
        <BuilderTab />
      </StudioCourseShell>
    </App>,
  );
}

beforeAll(async () => {
  // The builder tab, the workspace behind it and the bar's builder-only
  // controls are next/dynamic chunks. Warm them outside the per-test timeout:
  // the first transform of the editor graph is slow under vitest, and these
  // tests run on fake timers.
  await import("@/features/studio/builder/BuilderWorkspace");
  await import("@/features/studio/layout/BuilderBarControls");
  await import("@/features/studio/builder/LessonSwitcher");
}, 120_000);

beforeEach(() => {
  // The shell reads the viewport on mount, and the shared setup's matchMedia spy
  // is removed between tests; the builder chunk then needs the timers to settle.
  stubViewport();
  vi.useFakeTimers();
  api.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the builder while a course build commits lessons", () => {
  it("shows the committed blocks and keeps an edit typed while the refresh is in flight", async () => {
    let revision = 4;
    let content = plannedLesson();
    // What the build's log delivers next; the test pushes the done event when it
    // also makes the blocks committed server-side.
    let pendingEvents: BuildEventLike[] = [started, writing];
    let nextSeq = 3;
    let courseReads = 0;
    let releaseRefresh!: (value: unknown) => void;
    const refreshInFlight = new Promise(resolve => {
      releaseRefresh = resolve;
    });
    const posted: Array<{ revision?: number; ops: DraftOp[] }> = [];

    api.mockImplementation(
      async (path: string, init?: { revision?: number; body?: { ops: DraftOp[] } }) => {
        if (path === `/courses/${COURSE}`) {
          courseReads += 1;
          // The second read is the refresh the lesson-done event triggers: hold it
          // open so the author can type while it is in flight.
          if (courseReads === 2) return refreshInFlight;
          return draftResponse(revision, content);
        }
        if (path === `/agent/courses/${COURSE}/build`) return { build: { id: TASK } };
        if (path === `/agent/tasks/${TASK}`) return { id: TASK, state: "running" };
        if (path.startsWith(`/agent/tasks/${TASK}/events`)) {
          const batch = pendingEvents;
          pendingEvents = [];
          nextSeq += batch.length;
          return { events: batch, next_seq: nextSeq, done: false };
        }
        if (path === `/courses/${COURSE}/ops`) {
          const ops = init?.body?.ops ?? [];
          posted.push({ revision: init?.revision, ops });
          revision += 1;
          return { revision, content: applyOps(content, ops) };
        }
        throw new Error(`Unexpected path ${path}`);
      },
    );

    mountBuilder();
    await flushAsync();
    await settleBuilder();

    // The draft is the older revision: the lesson is planned but has no blocks yet.
    expect(screen.getByText(/No blocks yet\./)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "What a component is" })).toBeNull();

    // The build commits this lesson: the server holds its blocks at the next
    // revision and the task stream reports the lesson done.
    content = committedLesson();
    revision = 5;
    pendingEvents = [done];
    await advance(2000);
    expect(courseReads).toBe(2);

    // The author types while that refresh is in flight. The whole point of the
    // merge is that this edit is not the price of seeing the build's blocks.
    fireEvent.click(screen.getByRole("button", { name: "Add text block" }));
    expect(screen.getByText("Write your explanation here.")).toBeInTheDocument();

    await act(async () => {
      releaseRefresh(draftResponse(revision, content));
      await flushAsync();
    });

    // The blocks the preview showed are in the builder, and the local edit survived
    // because the refresh replayed it on the committed content.
    expect(screen.getByRole("heading", { name: "What a component is" })).toBeInTheDocument();
    expect(screen.getByText("A component is a function that returns markup.")).toBeInTheDocument();
    expect(screen.getByText("Write your explanation here.")).toBeInTheDocument();

    // The queued edit is sent against the revision the build committed, not the stale one.
    await advance(800);
    expect(posted).toHaveLength(1);
    expect(posted[0].revision).toBe(5);
    expect(posted[0].ops).toEqual([
      expect.objectContaining({ op: "add_block", lesson_id: LESSON, index: 0 }),
    ]);
  });

  it("does not remount the builder when the build finishes, so unsaved edits stay and the course is read once", async () => {
    let courseReads = 0;
    let posts = 0;
    let pendingEvents: BuildEventLike[] = [
      started,
      done,
      status(4, "course_build.done", { lessons_done: 1, lessons_failed: 0 }),
    ];
    const content = committedLesson();

    api.mockImplementation(
      async (path: string, init?: { body?: { ops: DraftOp[] } }) => {
        if (path === `/courses/${COURSE}`) {
          courseReads += 1;
          return draftResponse(5, content);
        }
        if (path === `/agent/courses/${COURSE}/build`) return { build: { id: TASK } };
        if (path === `/agent/tasks/${TASK}`) return { id: TASK, state: "succeeded" };
        if (path.startsWith(`/agent/tasks/${TASK}/events`)) {
          const batch = pendingEvents;
          pendingEvents = [];
          return { events: batch, next_seq: 4, done: false };
        }
        if (path === `/courses/${COURSE}/ops`) {
          posts += 1;
          return { revision: 6, content: applyOps(content, init?.body?.ops ?? []) };
        }
        throw new Error(`Unexpected path ${path}`);
      },
    );

    mountBuilder();
    await flushAsync();
    await settleBuilder();
    await advance(2000);

    // The log already showed the lesson done, so the builder loads committed blocks.
    expect(screen.getByRole("heading", { name: "What a component is" })).toBeInTheDocument();

    // An unsaved edit, then several seconds of the strip's polling. The previous
    // wiring reloaded the whole studio when the build finished, which dropped
    // edits and read the course again on every remount.
    fireEvent.mouseEnter(screen.getByLabelText("Canvas block 1"));
    fireEvent.click(screen.getByRole("button", { name: "Duplicate block" }));
    await advance(800);
    expect(posts).toBe(1);
    await advance(6000);

    // The duplicate is still on the canvas: the build finishing did not remount the editor.
    expect(screen.getAllByLabelText(/^Canvas block \d+$/)).toHaveLength(3);
    // One load, one reconcile; a remount loop would keep reading.
    expect(courseReads).toBe(2);
    expect(posts).toBe(1);
  });
});
