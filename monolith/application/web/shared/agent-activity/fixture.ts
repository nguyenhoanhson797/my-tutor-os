/**
 * The fixture agent activity adapter (PR A).
 *
 * PR A mounts the drawer on no product surface and makes no backend call: the
 * provider is given this adapter instead of the HTTP one, so the lab page and
 * the specs can exercise the shell, the rows, filters, search, the detail pane
 * and the 5,000-event budget against the contract in `adapter.ts` without a
 * server.
 *
 * The data is built once from a seed so a reload renders the same tree: the
 * fixture is a recording, not random noise. Everything the contract promises is
 * honoured — opaque cursors (here a base64 index, never the model synthesising
 * one), server-side `kinds`/`q` filters, a `total` that reflects them, `pruned`
 * and `truncated`, and the span pair for delegations.
 */

import type {
  ActivityEvent,
  ActivityEventsPage,
  ActivityMode,
  ActivityRunSummary,
  ActivitySession,
  ActivitySessionsPage,
  ActivityStatus,
  AgentActivityAdapter,
  ListSessionsQuery,
  LoadEventsQuery,
} from "./adapter";
import { ACTIVITY_INPUT_KINDS } from "./adapter";

/** A tiny deterministic PRNG (mulberry32): the same seed builds the same log on every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function iso(base: number, ms: number): string {
  return new Date(base + ms).toISOString();
}

const T0 = Date.UTC(2026, 10, 21, 7, 2, 11); // 21 Nov 2026, 14:02:11 +07

export interface FixtureOptions {
  /** How many events the generated long session and the build carry; the perf spec asks for 5,000. */
  eventCount?: number;
  /** Seed for the generated log. */
  seed?: number;
}

const TOOL_NAMES = [
  "read_plan",
  "memory_search",
  "write_plan_block",
  "remember",
  "lesson.read",
  "course.outline",
  "web_search",
] as const;

const AGENT_KEYS = ["tutor", "planner", "lesson-writer", "lesson-critic"] as const;

const INPUT_KINDS = ACTIVITY_INPUT_KINDS;

/**
 * The sessions the lab lists: one per mode, plus a pruned build task, a second
 * chat conversation and the 5,000-event evaluation run.
 */
export function fixtureSessions(eventCount = 5_000): ActivitySession[] {
  return [
    {
      id: "conv-home-21nov",
      mode: "chat",
      surface: "home",
      title: "Home chat · session 21 Nov 14:02",
      startedAt: iso(T0, 0),
      endedAt: iso(T0, 53_000),
      status: "done",
      counts: { events: 2_418, turns: 3 },
    },
    {
      id: "task-build-1",
      mode: "build",
      surface: "builder",
      title: "Course build · Week 2 practice",
      courseId: "course-79",
      taskId: "task-build-1",
      startedAt: iso(T0, 3_600_000),
      endedAt: iso(T0, 4_400_000),
      status: "failed",
      counts: { events: 411, turns: 1 },
      pruned: true,
    },
    {
      id: "conv-lesson-21nov",
      mode: "teach",
      surface: "learner",
      title: "Lesson · Variables and scope",
      lessonId: "lesson-2",
      courseId: "course-79",
      startedAt: iso(T0, 7_200_000),
      endedAt: iso(T0, 7_290_000),
      status: "done",
      counts: { events: 96, turns: 1 },
    },
    {
      id: "conv-older",
      mode: "chat",
      surface: "home",
      title: "Home chat · session 20 Nov 09:14",
      startedAt: iso(T0, -86_400_000),
      endedAt: iso(T0, -86_340_000),
      status: "done",
      counts: { events: 180, turns: 2 },
    },
    {
      id: "task-long-1",
      mode: "chat",
      surface: "eval",
      title: "Evaluation run · 5,000 events",
      taskId: "task-long-1",
      startedAt: iso(T0, 0),
      status: "running",
      counts: { events: eventCount, turns: 1 },
    },
  ];
}

/**
 * The curated small session from the mock: run start, two input rows, thinking,
 * two tools, a proposal, a six-event sub-agent delegation, and a run finish. It
 * is what the shell spec can assert against line by line.
 */
export function curatedEvents(): ActivityEvent[] {
  const task = "task-home-turn-1";
  const master = task;
  const span = "span-planner-1";
  const at = (ms: number) => iso(T0, ms);
  return [
    { taskId: task, seq: 1, at: at(0), type: "run.started", spanId: master, actor: "tutor", payload: { mode: "chat", task_type: "home_chat", model: "claude-sonnet", engine: "deepagents" } },
    {
      taskId: task, seq: 2, at: at(0), type: "input", spanId: master,
      input: { kind: "chat", ref: "turn-1" },
      payload: { text: "Move practice before reading this week." },
    },
    {
      taskId: task, seq: 3, at: at(0), type: "input", spanId: master,
      input: { kind: "memory", ref: "memory:prefs" },
      payload: { text: "memory · 4 facts, 2 preferences" },
    },
    { taskId: task, seq: 4, at: at(1_000), type: "thinking", spanId: master, payload: { text: "the plan needs one swap, keep total time" } },
    {
      taskId: task, seq: 5, at: at(2_000), type: "tool_call", spanId: master,
      tool: { name: "read_plan", args: { week: 2, include_blocks: true }, ok: true, ms: 412 },
      payload: { call_id: "c1", name: "read_plan", label: "read_plan", kind: "read", args: "week 2" },
    },
    {
      taskId: task, seq: 6, at: at(2_412), type: "tool_result", spanId: master,
      payload: { call_id: "c1", ok: true, duration_ms: 412, summary: "3 lessons, 14 blocks" },
    },
    {
      taskId: task, seq: 7, at: at(3_000), type: "tool_call", spanId: master,
      tool: { name: "plan_update", args: { blocks: 1 }, ok: true, ms: 88 },
      payload: { call_id: "c2", name: "plan_update", label: "plan_update", kind: "propose", args: "1 proposal" },
    },
    {
      taskId: task, seq: 8, at: at(3_088), type: "tool_result", spanId: master,
      payload: { call_id: "c2", ok: true, duration_ms: 88, summary: "1 proposal" },
    },
    {
      taskId: task, seq: 9, at: at(4_000), type: "proposal", spanId: master,
      payload: { id: "p-1", summary: "Reorder Week 2", status: "approved", changes: ["Move practice ahead of reading"] },
    },
    // The delegation: an agent.started/finished pair on its own span, with children.
    { taskId: task, seq: 10, at: at(9_000), type: "agent.started", spanId: span, parentSpanId: master, actor: "planner" },
    { taskId: task, seq: 11, at: at(9_000), type: "input", spanId: span, parentSpanId: master, input: { kind: "context", ref: "course+lesson" }, payload: { text: "context · course + lesson map" } },
    { taskId: task, seq: 12, at: at(10_000), type: "tool_call", spanId: span, parentSpanId: master, tool: { name: "memory_search", args: { q: "practice preference" }, ok: true, ms: 96 }, payload: { call_id: "c3", name: "memory_search", kind: "memory", args: "practice preference" } },
    { taskId: task, seq: 13, at: at(10_096), type: "tool_result", spanId: span, parentSpanId: master, payload: { call_id: "c3", ok: true, duration_ms: 96, summary: "2 facts" } },
    { taskId: task, seq: 14, at: at(11_000), type: "tool_call", spanId: span, parentSpanId: master, tool: { name: "write_plan_block", args: { block: "b1" }, ok: false, ms: 1_100 }, payload: { call_id: "c4", name: "write_plan_block", kind: "propose", args: "retry existing block" } },
    { taskId: task, seq: 15, at: at(12_100), type: "tool_result", spanId: span, parentSpanId: master, payload: { call_id: "c4", ok: false, duration_ms: 1100, summary: "block id mismatch" } },
    { taskId: task, seq: 16, at: at(12_200), type: "thinking", spanId: span, parentSpanId: master, payload: { text: "retry with the existing block id" } },
    { taskId: task, seq: 17, at: at(13_400), type: "agent.finished", spanId: span, parentSpanId: master, actor: "planner", payload: { status: "done", started_at: at(9_000) } },
    // Back on the master span.
    { taskId: task, seq: 18, at: at(51_000), type: "tool_call", spanId: master, tool: { name: "remember", args: { facts: 2 }, ok: true, ms: 61 }, payload: { call_id: "c5", name: "remember", kind: "memory", args: "2 facts" } },
    { taskId: task, seq: 19, at: at(51_061), type: "tool_result", spanId: master, payload: { call_id: "c5", ok: true, duration_ms: 61, summary: "saved" } },
    { taskId: task, seq: 20, at: at(52_000), type: "run.finished", spanId: master, actor: "tutor", payload: { status: "ok", duration_ms: 52_000, tokens: 1_840, cost_usd: 0.0123 } },
  ];
}

/** The build task's rows: a two-lesson plan with one failure, padded to `count` with lesson writes. */
export function buildEvents(count = 411): ActivityEvent[] {
  const task = "task-build-1";
  const at = (ms: number) => iso(T0, 3_600_000 + ms);
  const rows: ActivityEvent[] = [
    {
      taskId: task, seq: 1, at: at(0), type: "status", spanId: task,
      payload: {
        code: "course_build.started",
        text: "Building your course",
        course_id: "course-79",
        lesson_count: 2,
        concurrency: 2,
        plan: [
          { module_id: "m-1", module_title: "Week 2", lesson_id: "l-1", title: "Practice", needs: ["writer"] },
          { module_id: "m-1", module_title: "Week 2", lesson_id: "l-2", title: "Review", needs: ["writer", "critic"] },
        ],
      },
    },
    {
      taskId: task, seq: 2, at: at(1_000), type: "status", spanId: task,
      payload: { code: "course_build.lesson", lesson_id: "l-1", module_id: "m-1", title: "Practice", state: "writing" },
    },
    {
      taskId: task, seq: 3, at: at(2_000), type: "status", spanId: task,
      payload: { code: "course_build.lesson", lesson_id: "l-1", module_id: "m-1", title: "Practice", state: "done" },
    },
    {
      taskId: task, seq: 4, at: at(3_000), type: "status", spanId: task,
      payload: { code: "course_build.lesson", lesson_id: "l-2", module_id: "m-1", title: "Review", state: "failed", reason: "review_rejected" },
    },
    {
      taskId: task, seq: 5, at: at(4_000), type: "status", spanId: task,
      payload: { code: "course_build.done", text: "Course built", lessons_done: 1, lessons_failed: 1 },
    },
  ];
  for (let seq = rows.length + 1; seq <= count; seq += 1) {
    const lesson = seq % 2 === 0 ? "l-1" : "l-2";
    rows.push({
      taskId: task, seq, at: at(4_000 + seq),
      type: "status", spanId: task,
      payload: {
        code: "course_build.lesson",
        lesson_id: lesson,
        module_id: "m-1",
        title: lesson === "l-1" ? "Practice" : "Review",
        state: "writing",
      },
    });
  }
  return rows;
}

/** The teach session: a small lesson turn with an attachment and one tool. */
export function teachEvents(): ActivityEvent[] {
  const task = "task-lesson-1";
  const at = (ms: number) => iso(T0, 7_200_000 + ms);
  return [
    { taskId: task, seq: 1, at: at(0), type: "run.started", spanId: task, actor: "tutor", payload: { mode: "teach", task_type: "learner_chat", model: "claude-sonnet", engine: "tool-loop" } },
    { taskId: task, seq: 2, at: at(0), type: "input", spanId: task, input: { kind: "attachment", ref: "attachment:notes.pdf" }, payload: { text: "attachment · notes.pdf" } },
    { taskId: task, seq: 3, at: at(500), type: "tool_call", spanId: task, tool: { name: "lesson.read", args: { lessonId: "lesson-2" }, ok: true, ms: 120 }, payload: { call_id: "t1", name: "lesson.read", kind: "read", args: "lesson-2" } },
    { taskId: task, seq: 4, at: at(620), type: "tool_result", spanId: task, payload: { call_id: "t1", ok: true, duration_ms: 120 } },
    { taskId: task, seq: 5, at: at(700), type: "model.call", spanId: task, payload: { model: "claude-sonnet", tokens_in: 900, tokens_out: 140, tokens_total: 1_040, tokens_cache_read: 0, tokens_cache_creation: 0, cost_usd: 0.0042, duration_ms: 640, streamed: true } },
    { taskId: task, seq: 6, at: at(1_000), type: "run.finished", spanId: task, actor: "tutor", payload: { status: "ok", duration_ms: 1_000, tokens: 1_040, cost_usd: 0.0042 } },
  ];
}

/** The 20 Nov conversation, so the picker has a second chat with its own turn title. */
export function olderChatEvents(): ActivityEvent[] {
  const task = "task-old-turn-1";
  const at = (ms: number) => iso(T0, -86_400_000 + ms);
  return [
    { taskId: task, seq: 1, at: at(0), type: "run.started", spanId: task, actor: "tutor", payload: { mode: "chat", task_type: "home_chat", model: "claude-sonnet" } },
    { taskId: task, seq: 2, at: at(0), type: "input", spanId: task, input: { kind: "chat", ref: "old-1" }, payload: { text: "Why the split?" } },
    { taskId: task, seq: 3, at: at(2_000), type: "run.finished", spanId: task, actor: "tutor", payload: { status: "ok", duration_ms: 2_000 } },
  ];
}

/**
 * The generated long log for the perf spec and the lab's 5,000-event session.
 * Cycles through every row kind and every input kind so a filter always has
 * something to keep, and opens a delegation every 40 events. Ordinary rows
 * also carry a rotating payload `block_id` (three blocks by thirds of the
 * run), so the lab's long session shows both block segments and the
 * ungrouped span-boundary rows between them; the perf spec reads only row
 * kinds, depths and counts, which the extra payload field does not change.
 */
export function generatedEvents(count: number, seed = 79): ActivityEvent[] {
  const random = seeded(seed);
  const task = "task-long-1";
  const master = task;
  const rows: ActivityEvent[] = [];
  let span = master;
  let parent: string | null = null;
  let subagentOpen = false;
  let spanStart = 0;

  for (let seq = 1; seq <= count; seq += 1) {
    const at = iso(T0, seq * 37);
    const roll = random();

    if (!subagentOpen && seq % 40 === 0) {
      span = `span-${task}-${seq}`;
      parent = master;
      subagentOpen = true;
      spanStart = seq;
      rows.push({ taskId: task, seq, at, type: "agent.started", spanId: span, parentSpanId: parent, actor: AGENT_KEYS[Math.floor(random() * AGENT_KEYS.length)] });
      continue;
    }
    if (subagentOpen && seq - spanStart >= 12) {
      rows.push({ taskId: task, seq, at, type: "agent.finished", spanId: span, parentSpanId: parent, actor: "planner", payload: { status: "done", started_at: iso(T0, spanStart * 37) } });
      span = master;
      parent = null;
      subagentOpen = false;
      continue;
    }

    const inSpan = span !== master;
    const base = { taskId: task, seq, at, spanId: span, ...(inSpan ? { parentSpanId: parent } : {}) };

    if (roll < 0.18) {
      const input = INPUT_KINDS[Math.floor(random() * INPUT_KINDS.length)];
      rows.push({ ...base, type: "input", input: { kind: input, ref: `ref-${seq}` }, payload: { text: `${input} · ${seq}` } });
      continue;
    }
    if (roll < 0.55) {
      const name = TOOL_NAMES[Math.floor(random() * TOOL_NAMES.length)];
      const ok = random() > 0.12;
      rows.push({
        ...base,
        type: "tool_call",
        tool: { name, args: { n: seq }, ok, ms: Math.round(random() * 2_000) },
        payload: { call_id: `c-${seq}`, name, label: name, kind: "other", args: `n=${seq}` },
      });
      continue;
    }
    if (roll < 0.65) {
      rows.push({ ...base, type: "thinking", payload: { text: `reasoning chunk ${seq}` } });
      continue;
    }
    if (roll < 0.72) {
      rows.push({ ...base, type: "proposal", payload: { id: `p-${seq}`, summary: `Proposal ${seq}`, status: seq % 2 ? "approved" : "pending" } });
      continue;
    }
    if (roll < 0.9) {
      rows.push({ ...base, type: "status", payload: { code: "mode.switch", text: `switched mode ${seq}` } });
      continue;
    }
    rows.push({ ...base, type: "model.call", payload: { model: "claude-sonnet", tokens_total: seq * 3, tokens_in: seq * 2, tokens_out: seq, cost_usd: 0.0001 * seq, duration_ms: 120, streamed: false } });
  }

  rows.unshift({ taskId: task, seq: 0, at: iso(T0, 0), type: "run.started", spanId: master, actor: "tutor", payload: { mode: "chat", task_type: "home_chat", model: "claude-sonnet", engine: "deepagents" } });
  rows.push({ taskId: task, seq: count + 1, at: iso(T0, (count + 1) * 37), type: "run.finished", spanId: master, actor: "tutor", payload: { status: "ok", duration_ms: (count + 1) * 37 } });
  // The block thirds (see the doc comment): span boundaries keep no block id,
  // so the delegation's own rows stay in the ungrouped remainder.
  const third = Math.max(1, Math.floor(count / 3));
  return rows.map(row => {
    if (row.type.startsWith("agent.") || row.type.startsWith("run.")) return row;
    const block = Math.min(3, 1 + Math.floor((row.seq - 1) / third));
    return {
      ...row,
      payload: { ...(row.payload ?? {}), block_id: `seed-block-${block}`, block_title: `Seed block ${block}` },
    };
  });
}

/** Base64url that works in the browser and in Node, so the lab and the specs share one cursor shape. */
function encodeCursor(index: number): string {
  const raw = `fixture:${index}`;
  if (typeof btoa === "function") {
    return btoa(raw).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  }
  return raw;
}

function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  try {
    const raw =
      typeof atob === "function"
        ? atob(cursor.replaceAll("-", "+").replaceAll("_", "/"))
        : cursor;
    const value = Number.parseInt(raw.replace("fixture:", ""), 10);
    return Number.isFinite(value) && value >= 0 ? value : 0;
  } catch {
    return 0;
  }
}

/** `q` is `payload::text ILIKE` on the server; the fixture matches the event's searchable text. */
function matchesQuery(event: ActivityEvent, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  const hay = [
    event.type,
    event.actor ?? "",
    event.tool?.name ?? "",
    typeof event.input?.ref === "string" ? event.input.ref : "",
    JSON.stringify(event.payload ?? {}),
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(needle);
}

function matchesKinds(
  event: ActivityEvent,
  kinds: readonly string[] | undefined,
  kindOf: (event: ActivityEvent) => string,
): boolean {
  return !kinds || kinds.length === 0 || kinds.includes(kindOf(event));
}

export interface FixtureAdapterOptions extends FixtureOptions {
  /** A clock so a caller can stamp live events deterministically. */
  now?: () => number;
}

/** The fixture adapter plus the seams the lab and the specs drive it with. */
export interface FixtureAdapter extends AgentActivityAdapter {
  sessions: ActivitySession[];
  /** Pushes one live event to every subscriber of a session, as `subscribe` would deliver it. */
  emitLive(sessionId: string, event: ActivityEvent): void;
  /** Number of live subscribers, so a spec can assert cleanup. */
  listenerCount(): number;
}

/**
 * Builds the fixture adapter. `kindOf` is injected (the model's `rowKindOf`) so
 * the fixture filters by the drawer's own row kinds without a circular import.
 */
export function createFixtureAdapter(
  kindOf: (event: ActivityEvent) => string,
  options: FixtureAdapterOptions = {},
): FixtureAdapter {
  const eventCount = options.eventCount ?? 5_000;
  const sessions = fixtureSessions(eventCount);
  const bySession = new Map<string, ActivityEvent[]>([
    ["conv-home-21nov", curatedEvents()],
    ["task-build-1", buildEvents(Math.min(eventCount, 5_000))],
    ["conv-lesson-21nov", teachEvents()],
    ["conv-older", olderChatEvents()],
    ["task-long-1", generatedEvents(eventCount, options.seed ?? 79)],
  ]);

  const listeners = new Set<{ sessionId: string; onEvent: (event: ActivityEvent) => void }>();

  return {
    sessions,

    async listSessions(query: ListSessionsQuery): Promise<ActivitySessionsPage> {
      const filtered = sessions.filter(session => {
        if (query.mode && session.mode !== query.mode) return false;
        if (query.courseId && session.courseId !== query.courseId) return false;
        if (query.lessonId && session.lessonId !== query.lessonId) return false;
        if (query.q) {
          const needle = query.q.toLowerCase();
          if (!`${session.title ?? ""} ${session.id}`.toLowerCase().includes(needle)) return false;
        }
        return true;
      });
      const start = decodeCursor(query.cursor);
      const limit = Math.max(1, query.limit);
      const items = filtered.slice(start, start + limit);
      const next = start + limit < filtered.length ? encodeCursor(start + limit) : undefined;
      return { items, ...(next ? { next } : {}), truncated: Boolean(next) };
    },

    async loadEvents(query: LoadEventsQuery): Promise<ActivityEventsPage> {
      let rows = bySession.get(query.sessionId) ?? [];
      if (query.taskId) rows = rows.filter(event => event.taskId === query.taskId);
      if (query.after) {
        const { taskId, seq } = query.after;
        rows = rows.filter(event => event.taskId === taskId && event.seq > seq);
      }
      const hasFilters = Boolean(query.q) || Boolean(query.kinds?.length);
      rows = rows.filter(event => matchesQuery(event, query.q ?? ""));
      rows = rows.filter(event => matchesKinds(event, query.kinds, kindOf));

      const start = decodeCursor(query.cursor);
      const limit = Math.max(1, query.limit);
      const slice = rows.slice(start, start + limit);
      const next = start + limit < rows.length ? encodeCursor(start + limit) : undefined;
      // The contract's `total` is the match count for this predicate, capped and
      // reported as "5000+" rather than run unbounded.
      const total: number | `${number}+` =
        hasFilters && rows.length >= 5_000 ? `${rows.length}+` : rows.length;
      return {
        items: slice,
        ...(next ? { next } : {}),
        truncated: Boolean(next),
        total,
      };
    },

    subscribe(query, onEvent) {
      const entry = { sessionId: query.sessionId, onEvent };
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },

    async getRunSummary(query: { taskId: string }): Promise<ActivityRunSummary> {
      const rows = bySession.get(query.taskId) ?? [];
      const done = rows.filter(
        event => event.type === "run.finished" || event.payload?.code === "course_build.done",
      ).length;
      const failed = rows.filter(event => {
        const code = event.payload?.code;
        return code === "course_build.cancelled" || event.payload?.state === "failed";
      }).length;
      const finished = rows.some(event => event.type === "run.finished");
      const finishRow = rows.find(event => event.type === "run.finished");
      const tokens = typeof finishRow?.payload?.tokens === "number" ? finishRow.payload.tokens : null;
      const cost = typeof finishRow?.payload?.cost_usd === "number" ? finishRow.payload.cost_usd : null;
      return {
        status: failed ? "failed" : finished ? "done" : "running",
        total: rows.length,
        done,
        failed,
        tokens,
        cost_usd: cost,
      };
    },

    emitLive(sessionId, event) {
      for (const entry of [...listeners]) {
        if (entry.sessionId === sessionId) entry.onEvent(event);
      }
    },

    listenerCount() {
      return listeners.size;
    },
  };
}

/** The mode filter labels, in the mock's pill order. */
export const MODE_PILLS: readonly ActivityMode[] = ["chat", "build", "teach"];

/** Session statuses the picker draws; exported for tests that build sessions. */
export const SESSION_STATUSES: readonly ActivityStatus[] = ["running", "done", "failed", "cancelled"];
