import { beforeEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({
  fetch: vi.fn(),
  stream: vi.fn(),
}));

vi.mock("@/shared/api/platform", () => ({
  platformFetch: (path: string, options?: unknown) =>
    options === undefined ? platform.fetch(path) : platform.fetch(path, options),
  openEventStream: (path: string, options?: unknown) =>
    options === undefined ? platform.stream(path) : platform.stream(path, options),
}));

import {
  createHttpActivityAdapter,
  eventTypesForKinds,
  mapTaskEvent,
  type StoredTaskEvent,
} from "@/shared/agent-activity/httpAdapter";
import { rowKindOf } from "@/shared/agent-activity/model";

const at = "2026-11-21T07:02:11.000Z";

function stored(over: Partial<StoredTaskEvent> & Pick<StoredTaskEvent, "seq" | "type">): StoredTaskEvent {
  return { payload: {}, span_id: null, parent_span_id: null, created_at: at, ...over };
}

beforeEach(() => {
  platform.fetch.mockReset();
  platform.stream.mockReset();
});

describe("mapTaskEvent", () => {
  it("places a null span under the master and passes the payload through as received", () => {
    const mapped = mapTaskEvent("task-1", stored({ seq: 1, type: "tool_call", payload: { name: "read_plan", args: "<redacted>" } }));
    expect(mapped).toMatchObject({ taskId: "task-1", seq: 1, spanId: "task-1", parentSpanId: null });
    expect(mapped?.payload).toEqual({ name: "read_plan", args: "<redacted>" });
  });

  it("maps the backend input kind onto the drawer filter vocabulary", () => {
    const mapped = mapTaskEvent("task-1", stored({ seq: 2, type: "input", payload: { kind: "message", text: "hello" } }));
    expect(mapped?.input).toEqual({ kind: "chat" });
    const memory = mapTaskEvent("task-1", stored({ seq: 3, type: "input", payload: { kind: "memory_read", ref: "memory:prefs" } }));
    expect(memory?.input).toEqual({ kind: "memory", ref: "memory:prefs" });
  });

  it("skips content_delta transport chunks and keeps sub-agent parentage", () => {
    expect(mapTaskEvent("task-1", stored({ seq: 4, type: "content_delta", payload: { text: "Hel" } }))).toBeNull();
    const child = mapTaskEvent(
      "task-1",
      stored({ seq: 5, type: "agent.started", span_id: "span-p", parent_span_id: "task-1", payload: { agent_key: "planner" } }),
    );
    expect(child).toMatchObject({ spanId: "span-p", parentSpanId: "task-1", actor: "planner" });
  });

  it("keeps the row's own task_id when a session carries several turns", () => {
    const mapped = mapTaskEvent(
      "conv-1",
      stored({ task_id: "task-2", seq: 7, type: "run.started", payload: { mode: "teach" } }),
    );
    expect(mapped).toMatchObject({ taskId: "task-2", spanId: "task-2", seq: 7 });
  });
});

describe("eventTypesForKinds", () => {
  it("translates the drawer's row kinds into stored event types and dedupes them", () => {
    expect(eventTypesForKinds(["tool"])).toEqual(["tool_call", "tool_result"]);
    expect(eventTypesForKinds(["run", "build.lesson"])).toEqual([
      "run.started",
      "run.finished",
      "status",
    ]);
    expect(eventTypesForKinds(["model"])).toEqual(["model.call"]);
  });
});

describe("the HTTP adapter over the activity endpoints", () => {
  it("lists chat, build and teach sessions from the activity sessions endpoint", async () => {
    platform.fetch.mockResolvedValue({
      sessions: [
        {
          id: "conv-1",
          mode: "chat",
          surface: "home_chat",
          title: "First chat",
          status: "succeeded",
          started_at: at,
          last_at: at,
          counts: { turns: 3, events: 12 },
          course_id: null,
          lesson_id: null,
          active_task_id: null,
        },
        {
          id: "task-build-1",
          mode: "build",
          surface: "course_build",
          title: "Build",
          status: "running",
          started_at: at,
          counts: { turns: 1 },
          active_task_id: "task-build-1",
        },
      ],
      next_cursor: null,
    });
    const adapter = createHttpActivityAdapter();
    const chat = await adapter.listSessions({ limit: 50 });
    expect(platform.fetch).toHaveBeenCalledWith("/agent/activity/sessions?limit=50");
    expect(chat.items[0]).toMatchObject({
      id: "conv-1",
      mode: "chat",
      surface: "home_chat",
      title: "First chat",
      startedAt: at,
      endedAt: at,
      status: "done",
      counts: { events: 12, turns: 3 },
    });
    expect(chat.items[1]).toMatchObject({
      id: "task-build-1",
      mode: "build",
      title: "Build",
      status: "running",
      taskId: "task-build-1",
      counts: { events: 0, turns: 1 },
    });

    platform.fetch.mockClear();
    platform.fetch.mockResolvedValue({ sessions: [], next_cursor: "page-2" });
    const build = await adapter.listSessions({
      mode: "build",
      courseId: "course-1",
      lessonId: "lesson-1",
      q: " essay ",
      cursor: "page-1",
      limit: 25,
    });
    expect(platform.fetch).toHaveBeenCalledWith(
      "/agent/activity/sessions?mode=build&course_id=course-1&lesson_id=lesson-1&q=essay&cursor=page-1&limit=25",
    );
    expect(build).toEqual({ items: [], next: "page-2", truncated: true });
  });

  it("scopes the active task of a chat, teach or build session to the live tail, keeping taskId for build only", async () => {
    platform.fetch.mockResolvedValue({
      sessions: [
        { id: "conv-active", mode: "chat", title: "Active chat", started_at: at, active_task_id: "task-chat-2" },
        { id: "conv-teach", mode: "teach", title: "Active lesson", started_at: at, active_task_id: "task-teach-2" },
        { id: "task-build-2", mode: "build", title: "Active build", started_at: at, active_task_id: "task-build-2" },
      ],
      next_cursor: null,
    });
    const adapter = createHttpActivityAdapter();
    const page = await adapter.listSessions({ limit: 50 });
    const [chat, teach, build] = page.items;
    // A chat/teach session's listing stays whole-session: the active task only
    // scopes the live tail.
    expect(chat.taskId).toBeUndefined();
    expect(chat).not.toHaveProperty("taskId");
    expect(chat.liveTailTaskId).toBe("task-chat-2");
    expect(teach.taskId).toBeUndefined();
    expect(teach).not.toHaveProperty("taskId");
    expect(teach.liveTailTaskId).toBe("task-teach-2");
    // A build session keeps its task id for the direct run read.
    expect(build.taskId).toBe("task-build-2");
    expect(build.liveTailTaskId).toBe("task-build-2");
  });

  it("replays a conversation session through the session events endpoint, never as a task id", async () => {
    platform.fetch.mockResolvedValue({
      events: [
        { task_id: "task-1", seq: 1, type: "run.started", payload: { mode: "chat", model: "m1" }, span_id: null, parent_span_id: null, created_at: at },
        { task_id: "task-1", seq: 2, type: "tool_call", payload: { name: "read_plan" }, span_id: null, parent_span_id: null, created_at: at },
      ],
      next_cursor: null,
      truncated: false,
      total: 2,
    });
    const adapter = createHttpActivityAdapter();
    const page = await adapter.loadEvents({ sessionId: "conv-1", limit: 200 });
    expect(platform.fetch).toHaveBeenCalledWith(
      "/agent/activity/sessions/conv-1/events?limit=200",
    );
    // The conversation id is a session id, not a task id: the old per-task
    // events path 404s and the drawer showed "Could not load the activity".
    expect(
      platform.fetch.mock.calls.some(([path]) => String(path).includes("/agent/tasks/")),
    ).toBe(false);
    expect(page.items.map(event => [event.taskId, event.type])).toEqual([
      ["task-1", "run.started"],
      ["task-1", "tool_call"],
    ]);
    expect(page.items[0].spanId).toBe("task-1");
    expect(page.total).toBe(2);
    expect(page.truncated).toBe(false);
  });

  it("sends kinds as stored event types and filters by the drawer's row kind", async () => {
    platform.fetch.mockImplementation(async (path: string) => {
      if (String(path).includes("kinds=tool_call")) {
        return {
          events: [
            { task_id: "task-1", seq: 2, type: "tool_call", payload: { name: "read_plan" }, created_at: at },
            { task_id: "task-1", seq: 3, type: "proposal", payload: { status: "pending" }, created_at: at },
          ],
          next_cursor: null,
          truncated: false,
          total: 2,
        };
      }
      if (String(path).includes("q=read_plan")) {
        return {
          events: [
            { task_id: "task-1", seq: 2, type: "tool_call", payload: { name: "read_plan" }, created_at: at },
          ],
          next_cursor: null,
          truncated: false,
          total: 1,
        };
      }
      return { events: [], next_cursor: null, truncated: false, total: 0 };
    });
    const adapter = createHttpActivityAdapter();
    const tools = await adapter.loadEvents({ sessionId: "conv-1", limit: 200, kinds: ["tool"] });
    expect(platform.fetch).toHaveBeenCalledWith(
      "/agent/activity/sessions/conv-1/events?limit=200&kinds=tool_call%2Ctool_result",
    );
    expect(tools.items.map(event => event.type)).toEqual(["tool_call"]);
    // The server total was the pre-filter count (2); the walk exhausted the
    // server, so the post-filtered match count is exact.
    expect(tools.total).toBe(1);
    expect(tools.truncated).toBe(false);

    platform.fetch.mockClear();
    const searched = await adapter.loadEvents({ sessionId: "conv-1", limit: 200, q: "read_plan" });
    expect(platform.fetch).toHaveBeenCalledWith(
      "/agent/activity/sessions/conv-1/events?limit=200&q=read_plan",
    );
    expect(searched.items.map(event => event.seq)).toEqual([2]);
  });

  it("walks server pages for a kinds filter until the post-filtered rows fill limit, keeping a lower-bound total", async () => {
    const requests: string[] = [];
    platform.fetch.mockImplementation(async (path: string) => {
      requests.push(String(path));
      const cursor = new URL(`http://x${path}`).searchParams.get("cursor");
      if (!cursor) {
        return {
          events: [
            { task_id: "task-build-1", seq: 1, type: "status", payload: { code: "course_build.started", text: "Building" }, created_at: at },
            { task_id: "task-build-1", seq: 2, type: "status", payload: { code: "course_build.lesson", lesson_id: "l-1", title: "Practice", state: "writing" }, created_at: at },
          ],
          next_cursor: "cur-2",
          truncated: true,
          total: 4,
        };
      }
      return {
        events: [
          { task_id: "task-build-1", seq: 3, type: "status", payload: { code: "course_build.lesson", lesson_id: "l-1", title: "Practice", state: "done" }, created_at: at },
          { task_id: "task-build-1", seq: 4, type: "status", payload: { code: "course_build.lesson", lesson_id: "l-2", title: "Review", state: "writing" }, created_at: at },
        ],
        next_cursor: "cur-3",
        truncated: true,
        total: 4,
      };
    });
    const adapter = createHttpActivityAdapter();
    const page = await adapter.loadEvents({ sessionId: "task-build-1", limit: 3, kinds: ["build.lesson"] });
    expect(requests).toEqual([
      "/agent/activity/sessions/task-build-1/events?limit=3&kinds=status",
      "/agent/activity/sessions/task-build-1/events?limit=3&cursor=cur-2&kinds=status",
    ]);
    expect(page.items.map(event => event.seq)).toEqual([2, 3, 4]);
    expect(page.items.every(event => rowKindOf(event) === "build.lesson")).toBe(true);
    expect(page.items).toHaveLength(3);
    expect(page.next).toBe("cur-3");
    expect(page.truncated).toBe(true);
    // More pages remain behind `next`, so the true match count is only known to be at least 3.
    expect(page.total).toBe("3+");
  });

  it("reports the exact match count and no truncation when the kinds walk exhausts the server", async () => {
    platform.fetch.mockResolvedValue({
      events: [
        { task_id: "task-build-1", seq: 1, type: "status", payload: { code: "course_build.started", text: "Building" }, created_at: at },
        { task_id: "task-build-1", seq: 2, type: "status", payload: { code: "course_build.lesson", lesson_id: "l-1", title: "Practice", state: "writing" }, created_at: at },
        { task_id: "task-build-1", seq: 3, type: "status", payload: { code: "mode.switch", text: "switched mode" }, created_at: at },
        { task_id: "task-build-1", seq: 4, type: "status", payload: { code: "course_build.lesson", lesson_id: "l-2", title: "Review", state: "failed" }, created_at: at },
      ],
      next_cursor: null,
      truncated: false,
      total: 4,
    });
    const adapter = createHttpActivityAdapter();
    const page = await adapter.loadEvents({ sessionId: "task-build-1", limit: 200, kinds: ["build.lesson"] });
    expect(platform.fetch).toHaveBeenCalledTimes(1);
    expect(platform.fetch).toHaveBeenCalledWith(
      "/agent/activity/sessions/task-build-1/events?limit=200&kinds=status",
    );
    expect(page.items.map(event => event.seq)).toEqual([2, 4]);
    expect(page.items.every(event => rowKindOf(event) === "build.lesson")).toBe(true);
    // The server's pre-filter total was 4; the post-filter count is exact: 2.
    expect(page.total).toBe(2);
    expect(page.next).toBeUndefined();
    expect(page.truncated).toBe(false);
  });

  it("keeps an unfiltered read to one request with the server total", async () => {
    platform.fetch.mockResolvedValue({
      events: [
        { task_id: "task-build-1", seq: 1, type: "status", payload: { code: "course_build.started", text: "Building" }, created_at: at },
        { task_id: "task-build-1", seq: 2, type: "status", payload: { code: "mode.switch", text: "switched mode" }, created_at: at },
      ],
      next_cursor: "cur-2",
      truncated: true,
      total: "5000+",
    });
    const adapter = createHttpActivityAdapter();
    const page = await adapter.loadEvents({ sessionId: "task-build-1", limit: 2 });
    expect(platform.fetch).toHaveBeenCalledTimes(1);
    expect(page.items).toHaveLength(2);
    expect(page.total).toBe("5000+");
    expect(page.next).toBe("cur-2");
    expect(page.truncated).toBe(true);
  });

  it("pages a session with the server's opaque cursor", async () => {
    platform.fetch.mockImplementation(async (path: string) => {
      const cursor = new URL(`http://x${path}`).searchParams.get("cursor");
      return cursor
        ? {
            events: [
              { task_id: "task-1", seq: 3, type: "thinking", payload: { text: "plan" }, created_at: at },
              { task_id: "task-1", seq: 4, type: "model.call", payload: { model: "m1" }, created_at: at },
            ],
            next_cursor: null,
            truncated: false,
            total: 4,
          }
        : {
            events: [
              { task_id: "task-1", seq: 1, type: "run.started", payload: { mode: "chat", model: "m1" }, created_at: at },
              { task_id: "task-1", seq: 2, type: "tool_call", payload: { name: "read_plan" }, created_at: at },
            ],
            next_cursor: "cursor-2",
            truncated: true,
            total: 4,
          };
    });
    const adapter = createHttpActivityAdapter();
    const first = await adapter.loadEvents({ sessionId: "conv-1", limit: 2 });
    expect(first.items.map(event => event.seq)).toEqual([1, 2]);
    expect(first.next).toBe("cursor-2");
    expect(first.truncated).toBe(true);
    expect(first.total).toBe(4);

    const second = await adapter.loadEvents({ sessionId: "conv-1", limit: 2, cursor: first.next });
    expect(second.items.map(event => event.seq)).toEqual([3, 4]);
    expect(second.next).toBeUndefined();
    expect(second.truncated).toBe(false);
    expect(platform.fetch).toHaveBeenLastCalledWith(
      "/agent/activity/sessions/conv-1/events?limit=2&cursor=cursor-2",
    );
  });

  it("maps multi-turn rows to their own task and passes task_id/after_seq through", async () => {
    platform.fetch.mockResolvedValue({
      events: [
        { task_id: "task-1", seq: 1, type: "status", payload: { code: "working" }, created_at: at },
        { task_id: "task-2", seq: 1, type: "content", payload: { text: "answer" }, created_at: at },
      ],
      next_cursor: null,
      truncated: false,
      total: "5000+",
    });
    const adapter = createHttpActivityAdapter();
    const page = await adapter.loadEvents({ sessionId: "conv-1", limit: 200 });
    expect(page.items.map(event => [event.taskId, event.spanId])).toEqual([
      ["task-1", "task-1"],
      ["task-2", "task-2"],
    ]);
    expect(page.total).toBe("5000+");

    platform.fetch.mockClear();
    platform.fetch.mockResolvedValue({
      events: [{ task_id: "task-2", seq: 6, type: "content", payload: { text: "tail" }, created_at: at }],
      next_cursor: null,
      truncated: false,
      total: 1,
    });
    const tail = await adapter.loadEvents({
      sessionId: "conv-1",
      taskId: "task-2",
      after: { taskId: "task-2", seq: 5 },
      limit: 200,
    });
    expect(platform.fetch).toHaveBeenCalledWith(
      "/agent/activity/sessions/conv-1/events?limit=200&task_id=task-2&after_seq=5",
    );
    expect(tail.items[0].seq).toBe(6);
  });

  it("surfaces the server's 404 for a session it cannot read instead of inventing rows", async () => {
    platform.fetch.mockRejectedValue(Object.assign(new Error("not found"), { status: 404 }));
    const adapter = createHttpActivityAdapter();
    await expect(adapter.loadEvents({ sessionId: "conv-unknown", limit: 200 })).rejects.toThrow("not found");
    expect(platform.fetch).toHaveBeenCalledWith(
      "/agent/activity/sessions/conv-unknown/events?limit=200",
    );
  });

  it("reads the run summary in the e1257 shape", async () => {
    platform.fetch.mockResolvedValue({ status: "failed", total: 4, done: 2, failed: 1, tokens: 1200, cost_usd: 0.05 });
    const adapter = createHttpActivityAdapter();
    await expect(adapter.getRunSummary({ taskId: "task-1" })).resolves.toEqual({
      status: "failed",
      total: 4,
      done: 2,
      failed: 1,
      tokens: 1200,
      cost_usd: 0.05,
    });
    expect(platform.fetch).toHaveBeenCalledWith("/agent/tasks/task-1/summary");
  });

  it("tails the SSE stream from the seq cursor and stops on unsubscribe", async () => {
    const frame = [
      `id: 8`,
      `event: thinking`,
      `data: ${JSON.stringify({ seq: 8, type: "thinking", payload: { text: "live" }, span_id: null, parent_span_id: null, created_at: at })}`,
      ``,
      ``,
    ].join("\n");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(frame));
        controller.close();
      },
    });
    platform.stream.mockResolvedValue({ body });
    const adapter = createHttpActivityAdapter();
    const received: number[] = [];
    const stop = adapter.subscribe({ sessionId: "task-1", taskId: "task-1", after: { seq: 7 } }, event => {
      received.push(event.seq);
    });
    await vi.waitFor(() => expect(received).toEqual([8]));
    expect(platform.stream).toHaveBeenCalledWith("/agent/tasks/task-1/stream?after_seq=7", expect.anything());
    stop();
  });
});
