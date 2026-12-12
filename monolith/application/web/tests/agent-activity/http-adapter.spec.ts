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
  mapTaskEvent,
  type StoredTaskEvent,
} from "@/shared/agent-activity/httpAdapter";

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
});

describe("the HTTP adapter over today's endpoints", () => {
  it("lists chat sessions from the home threads and answers build honestly empty", async () => {
    platform.fetch.mockResolvedValue({
      items: [
        { id: "conv-1", created_at: at, last_message_at: at, title: "First chat", turns: 3 },
        { id: "conv-2", created_at: at, last_message_at: null, title: "", turns: 0 },
      ],
    });
    const adapter = createHttpActivityAdapter();
    const chat = await adapter.listSessions({ limit: 50 });
    expect(chat.items[0]).toMatchObject({ id: "conv-1", mode: "chat", title: "First chat", startedAt: at });
    // The home listing carries no status; the adapter omits rather than guesses.
    expect(chat.items[0].status).toBeUndefined();
    expect(platform.fetch).toHaveBeenCalledWith("/agent/home/conversations?limit=50");

    platform.fetch.mockClear();
    const build = await adapter.listSessions({ mode: "build", limit: 50 });
    expect(build.items).toEqual([]);
    expect(platform.fetch).not.toHaveBeenCalled();
  });

  it("replays a task by seq cursor, filters by kind and q, and pages by its own cursor", async () => {
    const pages: Record<string, unknown> = {
      "0": {
        events: [
          stored({ seq: 1, type: "run.started", payload: { mode: "chat", model: "m1" } }),
          stored({ seq: 2, type: "tool_call", payload: { name: "read_plan" } }),
        ],
        next_seq: 2,
        done: false,
      },
      "2": {
        events: [
          stored({ seq: 3, type: "thinking", payload: { text: "plan" } }),
          stored({ seq: 4, type: "model.call", payload: { model: "m1", tokens_total: 10 } }),
        ],
        next_seq: 4,
        done: true,
      },
    };
    platform.fetch.mockImplementation(async (path: string) => {
      const after = /after_seq=(\d+)/.exec(path)?.[1] ?? "0";
      return pages[after];
    });
    const adapter = createHttpActivityAdapter();
    const all = await adapter.loadEvents({ sessionId: "task-1", taskId: "task-1", limit: 200 });
    expect(all.items.map(event => event.type)).toEqual(["run.started", "tool_call", "thinking", "model.call"]);
    expect(all.total).toBe(4);

    const tools = await adapter.loadEvents({ sessionId: "task-1", taskId: "task-1", limit: 200, kinds: ["tool"] });
    expect(tools.items).toHaveLength(1);
    expect(tools.total).toBe(1);

    const searched = await adapter.loadEvents({ sessionId: "task-1", taskId: "task-1", limit: 200, q: "read_plan" });
    expect(searched.items.map(event => event.seq)).toEqual([2]);

    const first = await adapter.loadEvents({ sessionId: "task-1", taskId: "task-1", limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.next).toBeTruthy();
    const second = await adapter.loadEvents({ sessionId: "task-1", taskId: "task-1", limit: 2, cursor: first.next });
    expect(second.items.map(event => event.seq)).toEqual([3, 4]);
  });

  it("resolves a course session to its latest build task", async () => {
    platform.fetch.mockImplementation(async (path: string) => {
      if (path.includes("/courses/")) return { build: { id: "build-task-9" } };
      return { events: [stored({ seq: 1, type: "status", payload: { code: "course_build.started" } })], next_seq: 1, done: true };
    });
    const adapter = createHttpActivityAdapter();
    const page = await adapter.loadEvents({ sessionId: "course-9", limit: 200 });
    expect(page.items[0].taskId).toBe("build-task-9");
    expect(platform.fetch.mock.calls.some(([path]) => String(path).includes("/agent/tasks/build-task-9/events"))).toBe(true);
  });

  it("surfaces the server's 404 for a session it cannot read instead of inventing rows", async () => {
    platform.fetch.mockRejectedValue(Object.assign(new Error("not found"), { status: 404 }));
    const adapter = createHttpActivityAdapter();
    await expect(adapter.loadEvents({ sessionId: "conv-unknown", limit: 200 })).rejects.toThrow("not found");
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
