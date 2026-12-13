import { describe, expect, it } from "vitest";

import { createFixtureAdapter } from "@/shared/agent-activity/fixture";
import { blockOf, buildTree, depthOf, rowsFor, rowKindOf, type ActivityRow } from "@/shared/agent-activity/model";
import type { ActivityEvent } from "@/shared/agent-activity/adapter";

const adapter = () => createFixtureAdapter(rowKindOf, { eventCount: 60 });

function event(over: Partial<ActivityEvent> & Pick<ActivityEvent, "seq">): ActivityEvent {
  return {
    taskId: "task-1",
    at: new Date(Date.UTC(2026, 10, 21, 7, 2, 11) + over.seq * 1000).toISOString(),
    type: "thinking",
    spanId: "task-1",
    ...over,
  };
}

describe("rowKindOf", () => {
  it("reads the envelope's type before any payload", () => {
    // Corrections e1212/e1257: run.* is the run; agent.* only ever nests.
    expect(rowKindOf(event({ seq: 1, type: "run.started" }))).toBe("run");
    expect(rowKindOf(event({ seq: 2, type: "run.finished" }))).toBe("run");
    expect(rowKindOf(event({ seq: 3, type: "agent.started" }))).toBe("subagent");
    expect(rowKindOf(event({ seq: 4, type: "agent.started", parentSpanId: "task-1" }))).toBe("subagent");
    expect(rowKindOf(event({ seq: 5, type: "agent.finished" }))).toBe("subagent");
    expect(rowKindOf(event({ seq: 6, type: "model.call" }))).toBe("model");
    expect(rowKindOf(event({ seq: 7, type: "remembered" }))).toBe("input");
    expect(rowKindOf(event({ seq: 4, type: "tool_call" }))).toBe("tool");
    expect(rowKindOf(event({ seq: 5, type: "tool_result" }))).toBe("tool");
    expect(rowKindOf(event({ seq: 6, type: "proposal" }))).toBe("proposal");
    expect(rowKindOf(event({ seq: 7, type: "thinking" }))).toBe("message");
    expect(rowKindOf(event({ seq: 8, type: "status", payload: { code: "course_build.started" } }))).toBe("run");
    expect(rowKindOf(event({ seq: 9, type: "status", payload: { code: "course_build.lesson" } }))).toBe("build.lesson");
    expect(rowKindOf(event({ seq: 10, type: "input", input: { kind: "memory" } }))).toBe("input");
  });

  it("shows an unknown type as a message rather than dropping it", () => {
    expect(rowKindOf(event({ seq: 1, type: "some.future.event" }))).toBe("message");
  });

  it("a tool family needs a name or a tool field", () => {
    expect(rowKindOf(event({ seq: 1, type: "tool.read" }))).toBe("message");
    expect(rowKindOf(event({ seq: 2, type: "tool.read", tool: { name: "read_plan" } }))).toBe("tool");
    expect(rowKindOf(event({ seq: 3, type: "tool.read", payload: { name: "read_plan" } }))).toBe("tool");
  });
});

describe("spans: depth and the page-boundary guard", () => {
  it("walks parentSpanId to the master", () => {
    const parentBySpan = new Map<string, string | null>([
      ["task-1", null],
      ["span-a", "task-1"],
      ["span-b", "span-a"],
    ]);
    const started = new Set(["span-a", "span-b"]);
    expect(depthOf(event({ seq: 1, spanId: "task-1" }), started, parentBySpan)).toBe(0);
    expect(depthOf(event({ seq: 2, spanId: "span-a", parentSpanId: "task-1" }), started, parentBySpan)).toBe(1);
    expect(depthOf(event({ seq: 3, spanId: "span-b", parentSpanId: "span-a" }), started, parentBySpan)).toBe(2);
  });

  it("a child whose agent.started is outside the page is depth 1, not a fake grandchild", () => {
    const parentBySpan = new Map<string, string | null>([
      ["span-cut", "task-1"],
      ["span-deep", "span-cut"],
    ]);
    // `span-cut` has no agent.started in this page.
    const started = new Set(["span-deep"]);
    expect(depthOf(event({ seq: 1, spanId: "span-deep", parentSpanId: "span-cut" }), started, parentBySpan)).toBe(1);
  });

  it("a malformed cycle stops instead of looping", () => {
    const parentBySpan = new Map<string, string | null>([
      ["a", "b"],
      ["b", "a"],
    ]);
    const started = new Set(["a", "b"]);
    expect(depthOf(event({ seq: 1, spanId: "a", parentSpanId: "b" }), started, parentBySpan)).toBeLessThanOrEqual(16);
  });

  it("counts a span's events for the collapsed group row", () => {
    const rows = rowsFor([
      event({ seq: 1, type: "run.started", spanId: "task-1" }),
      event({ seq: 2, type: "agent.started", spanId: "span-p", parentSpanId: "task-1", actor: "planner" }),
      event({ seq: 3, type: "thinking", spanId: "span-p", parentSpanId: "task-1" }),
      event({ seq: 4, type: "agent.finished", spanId: "span-p", parentSpanId: "task-1" }),
    ]);
    const group = rows.find(row => row.kind === "subagent" && row.event.type === "agent.started");
    expect(group?.subagent?.agentKey).toBe("planner");
    expect(group?.subagent?.eventCount).toBe(3);
  });
});

describe("model, input and error rows", () => {
  it("a model.call row carries its model, tokens and duration as received", () => {
    const rows = rowsFor([
      event({
        seq: 1,
        type: "model.call",
        payload: { model: "claude-sonnet", tokens_total: 1040, cost_usd: 0.0042, duration_ms: 640 },
      }),
    ]);
    expect(rows[0].kind).toBe("model");
    expect(rows[0].title).toBe("claude-sonnet");
    expect(rows[0].durationMs).toBe(640);
    expect(rows[0].status).toBe("ok");
  });

  it("a stored remembered event is a memory input row with its first fact", () => {
    const rows = rowsFor([
      event({
        seq: 1,
        type: "remembered",
        payload: { items: [{ category: "preference", text: "prefers morning practice" }] },
      }),
    ]);
    expect(rows[0].kind).toBe("input");
    expect(rows[0].inputKind).toBe("memory");
    expect(rows[0].title).toBe("prefers morning practice");
  });

  it("an input payload kind names the filter when the envelope carries none", () => {
    const rows = rowsFor([
      event({ seq: 1, type: "input", payload: { kind: "message", text: "hello" } }),
    ]);
    expect(rows[0].inputKind).toBe("chat");
    expect(rows[0].title).toBe("hello");
  });

  it("an error row shows its code as failed, not a build line", () => {
    const rows = rowsFor([event({ seq: 1, type: "error", payload: { code: "provider_unavailable" } })]);
    expect(rows[0].status).toBe("failed");
    expect(rows[0].title).toBe("provider_unavailable");
  });
});

describe("the tree", () => {
  const session = {
    id: "conv-1",
    mode: "chat" as const,
    title: "Home chat",
    startedAt: new Date(Date.UTC(2026, 10, 21, 7, 2, 11)).toISOString(),
    status: "done" as const,
  };

  const rows: ActivityRow[] = rowsFor([
    event({ seq: 1, taskId: "turn-1", type: "agent.started" }),
    event({ seq: 2, taskId: "turn-2", type: "agent.started" }),
    event({ seq: 3, taskId: "turn-2", type: "thinking" }),
  ]);

  it("one conversation with two turns gives one session header and two turn groups", () => {
    const tree = buildTree({ session, rows, total: 3 });
    expect(tree.groups.map(group => group.level)).toEqual(["session", "turn", "turn"]);
    expect(tree.groups[0].count).toBe(3);
    expect(tree.groups[1].count).toBe(1);
    expect(tree.groups[2].count).toBe(2);
  });

  it("a single-turn session collapses the turn level so the tree does not add a click", () => {
    const tree = buildTree({ session, rows: rows.filter(row => row.event.taskId === "turn-1"), total: 1 });
    expect(tree.groups.map(group => group.level)).toEqual(["turn"]);
  });

  it("a pruned session gets one banner group, never an error", () => {
    const tree = buildTree({ session: { ...session, pruned: true }, rows, total: 3 });
    expect(tree.groups[0].level).toBe("pruned");
    expect(tree.groups.some(group => group.level === "turn")).toBe(true);
  });

  it("an empty session has no groups", () => {
    expect(buildTree({ session: null, rows: [], total: 0 }).groups).toEqual([]);
  });
});

describe("block segments (item 298)", () => {
  const session = {
    id: "task-build-1",
    mode: "build" as const,
    title: "Course build",
    startedAt: new Date(Date.UTC(2026, 10, 21, 7, 2, 11)).toISOString(),
    status: "failed" as const,
  };

  it("reads the block from stored payload scope ids only", () => {
    const row = (seq: number, payload: Record<string, unknown>) =>
      rowsFor([event({ seq, type: "status", payload })])[0];
    // block_id wins over lesson_id; the title prefers the block's own title.
    expect(blockOf(row(1, { block_id: "b-1", block_title: "Intro", lesson_id: "l-9" }))).toEqual({
      key: "block:b-1",
      title: "Intro",
    });
    // A build lesson event groups by its lesson, titled by the payload title.
    expect(blockOf(row(2, { lesson_id: "l-1", title: "Practice" }))).toEqual({
      key: "lesson:l-1",
      title: "Practice",
    });
    // CamelCase spellings read the same, and a payload course prefixes the key.
    expect(blockOf(row(3, { blockId: "b-2", courseId: "c-1" }))?.key).toBe("c-1:block:b-2");
    expect(blockOf(row(4, { course_id: "c-1", lesson_id: "l-1" }))?.key).toBe("c-1:lesson:l-1");
    // No payload scope id: the row stays ungrouped, whatever its kind.
    expect(blockOf(row(5, { text: "thinking out loud" }))).toBeNull();
    expect(
      blockOf(rowsFor([event({ seq: 6, type: "tool_call", tool: { name: "write_plan_block", args: { block: "b1" } }, payload: { args: "retry" } })])[0]),
    ).toBeNull();
  });

  it("buckets a turn into first-appearance segments with an ungrouped remainder", () => {
    const rows = rowsFor([
      event({ seq: 1, type: "run.started" }),
      event({ seq: 2, type: "status", payload: { code: "course_build.lesson", lesson_id: "l-1", title: "Practice", state: "writing" } }),
      event({ seq: 3, type: "thinking" }),
      event({ seq: 4, type: "status", payload: { code: "course_build.lesson", lesson_id: "l-2", title: "Review", state: "writing" } }),
      event({ seq: 5, type: "status", payload: { code: "course_build.lesson", lesson_id: "l-1", title: "Practice", state: "done" } }),
      event({ seq: 6, type: "run.finished" }),
    ]);
    const tree = buildTree({ session, rows, total: rows.length });
    expect(tree.groups.map(group => group.level)).toEqual(["turn"]);
    const [turn] = tree.groups;
    // The turn's own row list and count are untouched by segmentation.
    expect(turn.rows).toHaveLength(6);
    expect(turn.count).toBe(6);
    expect(turn.segments?.map(segment => [segment.key, segment.title, segment.rows.length])).toEqual([
      [null, null, 3],
      ["lesson:l-1", "Practice", 2],
      ["lesson:l-2", "Review", 1],
    ]);
    // Interleaved writes cluster: both Practice rows sit in its one segment.
    expect(turn.segments?.[1].rows.map(row => row.event.seq)).toEqual([2, 5]);
  });

  it("a run with no block ids is one ungrouped segment, exactly as before", () => {
    const rows = rowsFor([event({ seq: 1, type: "run.started" }), event({ seq: 2, type: "thinking" })]);
    const tree = buildTree({ session, rows, total: 2 });
    expect(tree.groups[0].segments).toHaveLength(1);
    expect(tree.groups[0].segments?.[0].key).toBeNull();
    expect(tree.groups[0].segments?.[0].rows).toHaveLength(2);
  });
});

describe("the fixture adapter honours the contract", () => {
  it("listSessions filters by mode and pages with an opaque cursor", async () => {
    const fixture = adapter();
    const chat = await fixture.listSessions({ mode: "chat", limit: 1 });
    expect(chat.items.every(item => item.mode === "chat")).toBe(true);
    expect(chat.next).toBeTruthy();
    // The cursor is opaque: not a bare number the client could synthesise.
    expect(chat.next).not.toBe("1");
    const second = await fixture.listSessions({ mode: "chat", limit: 1, cursor: chat.next });
    expect(second.items[0]?.id).not.toBe(chat.items[0]?.id);
    expect(second.items[0]?.mode).toBe("chat");
  });

  it("loadEvents filters by kinds server-side and reports the matching total", async () => {
    const fixture = adapter();
    const page = await fixture.loadEvents({ sessionId: "conv-home-21nov", limit: 200, kinds: ["tool"] });
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.every(item => rowKindOf(item) === "tool")).toBe(true);
    expect(page.total).toBe(page.items.length);
  });

  it("loadEvents filters by q over the event's text", async () => {
    const fixture = adapter();
    const page = await fixture.loadEvents({ sessionId: "conv-home-21nov", limit: 200, q: "read_plan" });
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.every(item => JSON.stringify(item.payload ?? {}).includes("read_plan") || item.tool?.name === "read_plan")).toBe(true);
  });

  it("loadEvents pages with cursor and after", async () => {
    const fixture = adapter();
    const first = await fixture.loadEvents({ sessionId: "task-long-1", limit: 10 });
    expect(first.items).toHaveLength(10);
    expect(first.truncated).toBe(true);
    const next = await fixture.loadEvents({ sessionId: "task-long-1", limit: 10, cursor: first.next });
    expect(next.items[0]).not.toEqual(first.items[0]);
    const tail = await fixture.loadEvents({
      sessionId: "conv-home-21nov",
      limit: 200,
      taskId: "task-home-turn-1",
      after: { taskId: "task-home-turn-1", seq: 18 },
    });
    expect(tail.items.every(item => item.seq > 18)).toBe(true);
  });

  it("getRunSummary reports the build's own counts", async () => {
    const fixture = adapter();
    const summary = await fixture.getRunSummary({ taskId: "task-build-1" });
    expect(summary.failed).toBeGreaterThan(0);
    expect(summary.status).toBe("failed");
    // The e1257 shape: usage is null until a run.finished row reports it.
    expect(summary.tokens).toBeNull();
    expect(summary.cost_usd).toBeNull();
    const teach = await fixture.getRunSummary({ taskId: "conv-lesson-21nov" });
    expect(teach.tokens).toBe(1040);
    expect(teach.cost_usd).toBe(0.0042);
  });

  it("subscribe delivers live events and unsubscribes cleanly", () => {
    const fixture = adapter();
    const received: ActivityEvent[] = [];
    const stop = fixture.subscribe({ sessionId: "conv-home-21nov", after: { seq: 20 } }, item => received.push(item));
    expect(fixture.listenerCount()).toBe(1);
    fixture.emitLive("conv-home-21nov", event({ seq: 21, type: "thinking" }));
    fixture.emitLive("other-session", event({ seq: 22, type: "thinking" }));
    expect(received).toHaveLength(1);
    stop();
    expect(fixture.listenerCount()).toBe(0);
  });
});
