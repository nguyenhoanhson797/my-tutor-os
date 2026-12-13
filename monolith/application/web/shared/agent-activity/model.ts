/**
 * The drawer's row model: every `ActivityEvent` becomes exactly one drawable row,
 * and the rows fold into the tree the drawer renders.
 *
 * The existing chat reducer (`shared/chat/activity.ts`) already knows the shapes
 * a live turn uses — tool calls and results, thinking chunks, status codes and the
 * `course_build.*` family — so this module reuses it rather than re-parsing those
 * payloads: `applyActivityEvent`, `buildRowText` and `formatDuration` are the same
 * functions the chat timeline calls. What is new here is only what the chat
 * reducer was never asked for: the `run`, `input`, `proposal`, `message`,
 * `build.lesson` and `model` kinds, and the span tree.
 *
 * Everything in this file is pure so the perf spec can drive 5,000 events through
 * it with no DOM.
 */

import {
  applyActivityEvent,
  buildRowText,
  BUILD_CODE_PREFIX,
  formatDuration,
  type ActivityEvent as ChatActivityEvent,
  type ChatActivityItem,
  type ToolActivity,
} from "@/shared/chat/activity";

import type {
  ActivityEvent,
  ActivityInputKind,
  ActivityMode,
  ActivitySession,
  ActivityToolCall,
} from "./adapter";
import { formatClock, isoOrRaw, prettyValue, spanDurationMs } from "./format";

export { formatClock, formatClockMs, formatTotal, spanDurationMs, prettyValue } from "./format";

/**
 * The seven row kinds the memo names (§3). A row is exactly one kind; `message`
 * is the chat reducer's thinking/status line, `tool` its tool call, and the rest
 * are read from the envelope's type and payload.
 */
export const ROW_KINDS = [
  "run",
  "message",
  "input",
  "tool",
  "proposal",
  "build.lesson",
  "subagent",
  "model",
] as const;

export type RowKind = (typeof ROW_KINDS)[number];

/** The kinds offered as an "kinds" filter, in the memo's order. */
const FILTERABLE_KINDS: readonly RowKind[] = [
  "run",
  "message",
  "input",
  "tool",
  "proposal",
  "build.lesson",
  "model",
];

/**
 * `agent.started` / `agent.finished` open and close a sub-agent delegation
 * (correction e1257): they are sub-agents only and only ever nest. The run
 * itself is grouped by `run.started` / `run.finished`, never by `agent.*`
 * and never derived from the task row.
 */
const AGENT_STARTED = "agent.started";
const AGENT_FINISHED = "agent.finished";
const RUN_STARTED = "run.started";
const RUN_FINISHED = "run.finished";
const MODEL_CALL = "model.call";

/** Lesson states the build fold reports (`shared/course-build/buildEvents.ts`). */
const LESSON_STATES = new Set([
  "queued",
  "writing",
  "authoring_quiz",
  "reviewing",
  "revising",
  "done",
  "failed",
]);

/** Fallback text caps, matching the chat reducer's own so a row never blows up. */
const MAX_TEXT = 4000;

/** The structured detail a row carries into the detail pane. */
export interface RowDetail {
  /** Pretty-printed arguments, exactly as received. */
  args?: string;
  /** Pretty-printed result, exactly as received. */
  result?: string;
  /** The raw event payload, pretty-printed, for the Copy JSON action. */
  payload?: string;
  /** The event that triggered this one, when the envelope carries `input`. */
  triggeredBy?: { kind: ActivityInputKind; ref?: string };
}

export interface ActivityRow {
  /** Stable across a reload: the task and the per-task seq. */
  key: string;
  kind: RowKind;
  event: ActivityEvent;
  /** ISO timestamp, formatted at render time in the viewer's locale. */
  at: string;
  /** Depth from the master span: 0 for the session's own events, 1+ inside a delegation. */
  depth: number;
  /** Human summary for the tree line. */
  title: string;
  /** Secondary line: tool result summary, a lesson's failure reason, an input's ref. */
  summary?: string;
  /** `tool` and `build.lesson` rows carry a state; run rows carry the run's status too. */
  status?: "running" | "ok" | "failed" | "done" | "cancelled" | string;
  durationMs?: number | null;
  tool?: ActivityToolCall;
  /** For input rows: which of the four filters it answers. */
  inputKind?: ActivityInputKind;
  /** For proposal rows: the summary line and the decision. */
  proposal?: { summary: string; decision: string };
  /** For build.lesson rows: the lesson's state and, on failure, its reason. */
  lesson?: { title: string; state: string; reason?: string };
  /** For subagent spans: the child span's agent key and its event count. */
  subagent?: { agentKey: string; spanId: string; eventCount: number; parentSpanId?: string | null };
  detail: RowDetail;
}

/**
 * One block segment inside a turn (memo §3, the last grouping level):
 * `course > block`. A segment is the rows carrying one block key, bucketed
 * together in first-appearance order; the segment with `key === null` is the
 * ungrouped remainder — the rows whose stored payload names no block or
 * lesson — kept in the turn without a header of its own.
 */
export interface BlockSegment {
  /** `block:<id>` / `lesson:<id>`, prefixed by the payload's course id when it carries one; null for the remainder. */
  key: string | null;
  title: string | null;
  rows: ActivityRow[];
}

/** A group in the tree: a run, a turn, or a feature's own header. */
export interface RowGroup {
  key: string;
  /** `mode` / `session` / `turn` / `pruned` — the tree level the row sits at. */
  level: "mode" | "session" | "turn" | "pruned";
  title: string;
  count: number;
  rows: ActivityRow[];
  /** Turn groups only: the block segments inside the turn, remainder first-appearance included. */
  segments?: BlockSegment[];
}

export interface ActivityTree {
  groups: RowGroup[];
  /** The rows in draw order, for keyboard navigation and the window. */
  rows: ActivityRow[];
  /** True when the adapter said the page was cut by limit or bytes. */
  truncated: boolean;
  /** The adapter's `total` for this page: rows loaded, or the server's match count. */
  total: number | `${number}+`;
}

/* -------------------------------------------------------------------------- */
/* Event classification                                                        */
/* -------------------------------------------------------------------------- */

function str(value: unknown, max = MAX_TEXT): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isAgentEvent(event: ActivityEvent): boolean {
  return event.type === AGENT_STARTED || event.type === AGENT_FINISHED;
}

/**
 * The row kind of one event. The envelope's `type` is the discriminator.
 * Corrections e1212/e1257: `run.*` is the run, `agent.*` only ever nests as a
 * sub-agent, one `model.call` is one model row, and the stored `remembered`
 * event is the memory write the inputs filter names.
 */
export function rowKindOf(event: ActivityEvent): RowKind {
  const type = event.type;

  if (type === RUN_STARTED || type === RUN_FINISHED) return "run";
  if (isAgentEvent(event)) return "subagent";
  if (type === MODEL_CALL) return "model";
  if (type === "remembered") return "input";

  // A build event may name its family in `type` or in `payload.code` on a
  // `status` event; both are the same `course_build.*` family the build fold reads.
  const code = str(record(event.payload)?.code, 80);
  if (type.startsWith(BUILD_CODE_PREFIX) || code.startsWith(BUILD_CODE_PREFIX)) {
    const lessonCode = `${BUILD_CODE_PREFIX}lesson`;
    return type === lessonCode || code === lessonCode ? "build.lesson" : "run";
  }
  // Both feed the chat reducer's tool rows: a tool call/result pair on a chat
  // task, or a `tool.*` event that carries its own `tool` field. `tool_call` and
  // `tool_result` are tool rows by definition, even when the envelope is sparse.
  if (type === "tool_call" || type === "tool_result") return "tool";
  if (type.startsWith("tool.")) {
    if (event.tool) return "tool";
    const name = str(record(event.payload)?.name, 120) || str(record(event.payload)?.tool, 120);
    return name ? "tool" : "message";
  }

  if (type === "proposal") return "proposal";

  if (type === "input" || event.input) return "input";

  if (type === "thinking" || type === "status" || type === "content") return "message";

  // Unknown types still happened; the drawer shows them as a message line rather
  // than dropping work, the same choice the chat reducer makes.
  return "message";
}

/* -------------------------------------------------------------------------- */
/* One event -> one row                                                        */
/* -------------------------------------------------------------------------- */

function timeOf(iso: string): string {
  return isoOrRaw(iso);
}

function inputTitle(kind: ActivityInputKind, ref: string | undefined, payload: Record<string, unknown>): string {
  const text = str(payload.text, 200) || str(payload.summary, 200);
  if (text) return text;
  if (ref) return ref;
  return kind;
}

/**
 * The input kind a stored `input` payload names when the envelope carries no
 * `input` field of its own. The backend writes `message` for the user's own
 * words; context and memory reads are the parallel brief's kinds, mapped
 * here so they render correctly the moment they arrive.
 */
function payloadInputKind(payload: Record<string, unknown>): ActivityInputKind | undefined {
  const kind = str(payload.kind, 40);
  if (kind === "message" || kind === "chat") return "chat";
  if (kind === "context") return "context";
  if (kind === "memory" || kind === "memory_read" || kind === "memory.read") return "memory";
  if (kind === "attachment") return "attachment";
  return undefined;
}

/** The first fact a stored `remembered` event kept, for its input row's line. */
function rememberedTitle(payload: Record<string, unknown>): string {
  const items = payload.items;
  if (!Array.isArray(items)) return "";
  for (const item of items) {
    const text = str(record(item)?.text, 200);
    if (text) return text;
  }
  return "";
}

function lessonTitle(payload: Record<string, unknown>): string {
  return str(payload.title, 200) || str(payload.lesson_id, 80) || str(payload.module_title, 200);
}

/**
 * The chat reducer's own row for a thinking / status / tool event, so the
 * drawer's line for those events is literally the one the chat timeline draws.
 * Returns null for an event the reducer has no row for.
 */
function chatRow(event: ActivityEvent): ChatActivityItem | null {
  const chatEvent: ChatActivityEvent = {
    seq: event.seq,
    type: event.type,
    payload: event.payload,
  };
  const items = applyActivityEvent([], chatEvent);
  const item = items[items.length - 1];
  return item ?? null;
}

function buildLessonStatus(state: string): ActivityRow["status"] {
  if (state === "failed") return "failed";
  if (state === "done") return "done";
  return "running";
}

function proposalDecision(payload: Record<string, unknown>): string {
  return str(payload.status, 40) || str(payload.decision, 40) || "pending";
}

/**
 * One event as one row. The row kind chooses what the title, summary and detail
 * fields are; every row keeps its event so the detail pane and Copy JSON can
 * show it exactly as received.
 */
export function rowFor(event: ActivityEvent, depth: number): ActivityRow {
  const kind = rowKindOf(event);
  const payload = event.payload ?? {};
  const base: Pick<ActivityRow, "key" | "kind" | "event" | "at" | "depth" | "title"> = {
    key: `${event.taskId}:${event.seq}`,
    kind,
    event,
    at: timeOf(event.at),
    depth,
    title: event.type,
  };

  switch (kind) {
    case "tool": {
      const chat = chatRow(event);
      if (chat?.type === "tool") {
        const tool: ToolActivity = chat;
        return {
          ...base,
          title: tool.summary || tool.label || tool.name,
          summary: tool.summary || undefined,
          status: tool.status === "running" ? "running" : tool.status,
          durationMs: tool.durationMs,
          tool: {
            name: tool.name || tool.label,
            args: tool.args || undefined,
            result: tool.summary || undefined,
            ok: tool.status !== "failed",
            ms: tool.durationMs ?? undefined,
          },
          detail: {
            // The envelope's own `tool` carries the full arguments when the
            // adapter sent them; the chat reducer's row carries the summary.
            args: prettyValue(event.tool?.args) ?? (tool.args || undefined),
            result: prettyValue(event.tool?.result) ?? (tool.summary || undefined),
            payload: prettyValue(event.payload),
            triggeredBy: event.input ? { kind: event.input.kind, ref: event.input.ref } : undefined,
          },
        };
      }
      const tool = event.tool ?? { name: event.type };
      return {
        ...base,
        title: tool.name || event.type,
        status: tool.ok === false ? "failed" : tool.ms !== undefined ? "ok" : "running",
        durationMs: tool.ms ?? null,
        tool,
        detail: {
          args: prettyValue(tool.args),
          result: prettyValue(tool.result),
          payload: prettyValue(event.payload),
          triggeredBy: event.input ? { kind: event.input.kind, ref: event.input.ref } : undefined,
        },
      };
    }

    case "run": {
      const finish = event.type === RUN_FINISHED;
      const status =
        str(payload.status, 40) || (finish ? "done" : "running");
      const model = str(payload.model, 80);
      const actor = event.actor ? ` · ${event.actor}` : "";
      const label = finish ? "finished" : "started";
      const title = `${label}${model ? ` · ${model}` : ""}${actor}`;
      return {
        ...base,
        title,
        status,
        durationMs: typeof payload.duration_ms === "number" ? payload.duration_ms : spanDurationMs(
          str(payload.started_at, 40) || event.at,
          finish ? event.at : undefined,
        ),
        detail: {
          args: undefined,
          result: prettyValue(payload),
          payload: prettyValue(event.payload),
        },
      };
    }

    case "input": {
      const kindOfInput =
        event.input?.kind ??
        (event.type === "remembered" ? "memory" : undefined) ??
        payloadInputKind(payload) ??
        "context";
      const ref = event.input?.ref;
      const remembered = event.type === "remembered" ? rememberedTitle(payload) : "";
      return {
        ...base,
        title: remembered || inputTitle(kindOfInput, ref, payload),
        inputKind: kindOfInput,
        summary: ref,
        detail: {
          payload: prettyValue(event.payload),
          triggeredBy: { kind: kindOfInput, ref },
        },
      };
    }

    case "model": {
      const modelName = str(payload.model, 120) || MODEL_CALL;
      const tokens = typeof payload.tokens_total === "number" ? payload.tokens_total : null;
      const cost = typeof payload.cost_usd === "number" ? payload.cost_usd : null;
      return {
        ...base,
        title: modelName,
        summary: [
          tokens !== null ? `${tokens}` : "",
          cost !== null ? `$${cost.toFixed(4)}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
        status: payload.error ? "failed" : "ok",
        durationMs: typeof payload.duration_ms === "number" ? payload.duration_ms : null,
        detail: {
          result: prettyValue(payload),
          payload: prettyValue(event.payload),
        },
      };
    }

    case "proposal": {
      const summary = str(payload.summary, 200) || str(payload.title, 200);
      const decision = proposalDecision(payload);
      return {
        ...base,
        title: summary || "proposal",
        status: decision === "approved" || decision === "accepted" ? "done" : decision,
        proposal: { summary: summary || "proposal", decision },
        detail: { payload: prettyValue(event.payload) },
      };
    }

    case "build.lesson": {
      const state = str(payload.state, 40);
      const reason = str(payload.reason, 80);
      return {
        ...base,
        title: lessonTitle(payload) || "lesson",
        summary: reason || state,
        status: buildLessonStatus(state),
        lesson: { title: lessonTitle(payload) || "lesson", state, ...(reason ? { reason } : {}) },
        detail: { payload: prettyValue(event.payload) },
      };
    }

    case "subagent": {
      const agentKey = event.actor ? event.actor : str(payload.agent_key, 80);
      return {
        ...base,
        title: agentKey || "sub-agent",
        status: "running",
        subagent: {
          agentKey: agentKey || "sub-agent",
          spanId: event.spanId,
          eventCount: 0,
          parentSpanId: event.parentSpanId ?? null,
        },
        detail: { payload: prettyValue(event.payload) },
      };
    }

    case "message":
    default: {
      const chat = chatRow(event);
      if (chat?.type === "thinking") {
        return {
          ...base,
          title: chat.text.slice(0, 200),
          detail: { payload: prettyValue(event.payload), result: chat.text },
        };
      }
      if (chat?.type === "status") {
        return {
          ...base,
          title: chat.text,
          detail: { payload: prettyValue(event.payload) },
        };
      }
      if (event.type === "error") {
        const text = str(payload.message, 200) || str(payload.code, 80) || str(payload.reason, 200);
        return {
          ...base,
          title: text || event.type,
          status: "failed",
          detail: { payload: prettyValue(event.payload) },
        };
      }
      const text =
        str(payload.text, 200) || str(payload.message, 200) || buildRowText(str(payload.code, 80));
      return {
        ...base,
        title: text || event.type,
        detail: { payload: prettyValue(event.payload) },
      };
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Spans: depth, child counts, and the depth-1 guard                           */
/* -------------------------------------------------------------------------- */

/**
 * Depth and parentage are a walk over `parentSpanId`. The guard the memo asks
 * for: a page boundary can cut a span open, so a child whose `agent.started`
 * is not in the loaded window is drawn at depth 1 with no collapse, never as a
 * fake child of something else.
 *
 * `parentBySpan` is the page's own span -> parent map, so two pages never share
 * hidden state.
 */
export function depthOf(
  event: ActivityEvent,
  startedSpans: ReadonlySet<string>,
  parentBySpan: ReadonlyMap<string, string | null>,
): number {
  let depth = 0;
  let current: string | null | undefined = event.parentSpanId ?? null;
  const seen = new Set<string>([event.spanId]);
  while (current && depth < 16) {
    if (seen.has(current)) break; // a malformed cycle stops the walk, never loops
    seen.add(current);
    depth += 1;
    if (!startedSpans.has(current)) break;
    current = parentBySpan.get(current) ?? null;
  }
  return depth;
}

/**
 * Builds the rows for one page and counts each sub-agent span's events. The
 * count is events inside the span, not its children's children, so the group
 * line reads `n events` like the mock.
 */
export function rowsFor(events: readonly ActivityEvent[]): ActivityRow[] {
  const parentBySpan = new Map<string, string | null>();
  const startedSpans = new Set<string>();
  for (const event of events) {
    if (event.type === AGENT_STARTED) startedSpans.add(event.spanId);
    parentBySpan.set(event.spanId, event.parentSpanId ?? null);
  }
  const rows = events.map(event => rowFor(event, depthOf(event, startedSpans, parentBySpan)));

  // Count events per span, including the children's, for the group row.
  const perSpan = new Map<string, number>();
  for (const event of events) {
    perSpan.set(event.spanId, (perSpan.get(event.spanId) ?? 0) + 1);
  }
  for (const row of rows) {
    if (row.kind === "subagent" && row.event.type === AGENT_STARTED && row.subagent) {
      row.subagent.eventCount = perSpan.get(row.subagent.spanId) ?? 0;
    }
  }
  return rows;
}

/* -------------------------------------------------------------------------- */
/* The tree: groups per the memo's key order                                   */
/* -------------------------------------------------------------------------- */

/** The turn (task) level the memo folds into the tree: one session, N turns. */
export interface TurnBucket {
  taskId: string;
  title: string;
  rows: ActivityRow[];
}

export interface TreeInput {
  session: ActivitySession | null;
  rows: readonly ActivityRow[];
  total: number | `${number}+`;
  truncated?: boolean;
}

function formatSessionTitle(session: ActivitySession): string {
  const title = session.title?.trim();
  if (title) return title;
  const started = new Date(session.startedAt);
  if (Number.isNaN(started.getTime())) return session.mode;
  return `${session.mode} · ${started.toISOString().slice(0, 16).replace("T", " ")}`;
}

function turnTitle(rows: readonly ActivityRow[], locale: string): string {
  const first = rows[0];
  return first ? formatClock(first.at, locale) : "";
}

/**
 * The block a row belongs to, read from the payload scope ids the backend
 * already writes — never a new event type or field of our own (item 298, the
 * smallest reading of the memo's `course > block` levels):
 *
 * - `block_id` / `blockId`: the block-scoped tasks' id (`SCOPE_KEYS` in
 *   `tasks.py`, the sessions API's scope projection, `assist_block`).
 * - `lesson_id` / `lessonId`: every `course_build.lesson` and
 *   `course_build.agent` payload carries it (`course_build.py`), so a build
 *   run's long lesson stream groups by lesson — the block a build writes.
 *
 * A `course_id` / `courseId` on the same payload prefixes the key, so the
 * same block id under two courses never merges. Rows whose payload carries
 * neither id — the run, input, most tool, model, proposal and sub-agent
 * rows of a chat or teach run — return null and stay ungrouped under their
 * turn. Tool arguments are deliberately not read: stored events carry them
 * as a redacted summary string, so an args object only exists in the lab
 * fixture and grouping on it would split a call from its result.
 */
export function blockOf(row: ActivityRow): { key: string; title: string } | null {
  const payload = record(row.event.payload) ?? {};
  const course = str(payload.course_id, 80) || str(payload.courseId, 80);
  const prefix = course ? `${course}:` : "";
  const blockId = str(payload.block_id, 120) || str(payload.blockId, 120);
  if (blockId) {
    return {
      key: `${prefix}block:${blockId}`,
      title: str(payload.block_title, 200) || str(payload.title, 200) || blockId,
    };
  }
  const lessonId = str(payload.lesson_id, 120) || str(payload.lessonId, 120);
  if (lessonId) {
    return {
      key: `${prefix}lesson:${lessonId}`,
      title: str(payload.title, 200) || str(payload.module_title, 200) || lessonId,
    };
  }
  return null;
}

/**
 * Buckets one turn's rows into block segments: every block's rows together,
 * the ungrouped remainder as one headerless segment, each segment placed at
 * its first row's position. Interleaved lesson writes therefore cluster by
 * lesson instead of alternating down the tree, while the run's own opening
 * rows stay where they happened.
 */
export function segmentsOf(rows: readonly ActivityRow[]): BlockSegment[] {
  const segments: BlockSegment[] = [];
  const byKey = new Map<string, BlockSegment>();
  for (const row of rows) {
    const block = blockOf(row);
    const key = block?.key ?? null;
    let segment = key === null ? byKey.get("") : byKey.get(key);
    if (!segment) {
      segment = { key, title: block?.title ?? null, rows: [] };
      segments.push(segment);
      byKey.set(key ?? "", segment);
    }
    segment.rows.push(row);
  }
  return segments;
}

/**
 * Folds rows into the drawers' groups. The order is the memo's:
 * **mode > session > turn > course > block** — with the single-valued levels
 * collapsed to nothing, as the memo already does for a one-turn session: a
 * drawer view loads one session, so its mode is the header badge and its
 * (one) course adds no click; course ids still prefix block keys when a
 * payload carries one. The block level lives inside each turn as segments
 * (see `segmentsOf`) and is absent when no row names a block or lesson.
 * A `pruned` session shows one banner group at the top (the memo's §3
 * states), never a failure.
 *
 * `locale` is only used for the turn label's clock; pass `"en"` from a pure test.
 */
export function buildTree(input: TreeInput, locale = "en"): ActivityTree {
  const { session, rows, total, truncated } = input;
  if (!session || rows.length === 0) {
    return { groups: [], rows: [...rows], truncated: Boolean(truncated), total };
  }

  const byTask = new Map<string, ActivityRow[]>();
  for (const row of rows) {
    const list = byTask.get(row.event.taskId);
    if (list) list.push(row);
    else byTask.set(row.event.taskId, [row]);
  }

  const turns: TurnBucket[] = [...byTask.entries()].map(([taskId, taskRows]) => ({
    taskId,
    title: turnTitle(taskRows, locale),
    rows: taskRows,
  }));

  const groups: RowGroup[] = [];
  if (session.pruned) {
    groups.push({
      key: "pruned",
      level: "pruned",
      title: "pruned",
      count: 0,
      rows: [],
    });
  }

  if (turns.length === 1) {
    groups.push({
      key: `turn:${turns[0].taskId}`,
      level: "turn",
      title: formatSessionTitle(session),
      count: turns[0].rows.length,
      rows: turns[0].rows,
      segments: segmentsOf(turns[0].rows),
    });
  } else {
    groups.push({
      key: `session:${session.id}`,
      level: "session",
      title: formatSessionTitle(session),
      count: rows.length,
      rows: [],
    });
    for (const turn of turns) {
      groups.push({
        key: `turn:${turn.taskId}`,
        level: "turn",
        title: turn.title,
        count: turn.rows.length,
        rows: turn.rows,
        segments: segmentsOf(turn.rows),
      });
    }
  }

  return { groups, rows: [...rows], truncated: Boolean(truncated), total };
}

/* -------------------------------------------------------------------------- */
/* Timed helpers shared with the window and perf spec                          */
/* -------------------------------------------------------------------------- */

export { formatDuration };

/** The mode a session's badge shows, after a `mode.switch`. */
export function effectiveMode(session: ActivitySession): ActivityMode {
  return session.lastMode ?? session.mode;
}

/** The event count for the "N of M" header: unfiltered, the session's own count. */
export function headerCount(
  total: number | `${number}+`,
  filtered: boolean,
  session: ActivitySession | null,
): number | `${number}+` {
  if (!filtered && session?.counts?.events) return session.counts.events;
  return total;
}
