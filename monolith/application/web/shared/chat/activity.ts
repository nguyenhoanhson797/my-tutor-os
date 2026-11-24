/**
 * The activity model of one agent turn: the tool calls, results, thinking
 * chunks and status lines that led to the answer.
 *
 * Events arrive twice — live over SSE and replayed through the cursor poll —
 * so the reducer is a pure function over the same append-only log. Both paths
 * feed it event by event, which is what makes a replayed turn render exactly
 * like the one that streamed.
 */

/** The kinds a tool row is styled by. An unknown kind is `other`. */
export type ToolKind = "read" | "search" | "skill" | "memory" | "propose" | "mode" | "ask" | "other";

const TOOL_KINDS: ReadonlySet<string> = new Set([
  "read",
  "search",
  "skill",
  "memory",
  "propose",
  "mode",
  "ask",
  "other",
]);

/** A tool call, from its call to its result. Keyed by `call_id`. */
export interface ToolActivity {
  type: "tool";
  key: string;
  callId: string;
  /** The internal dotted name, e.g. `lesson.read`. */
  name: string;
  /** The human label, falling back to the name for an older backend. */
  label: string;
  kind: ToolKind;
  /** A short redacted summary of the arguments; may be empty. */
  args: string;
  status: "running" | "ok" | "failed";
  summary: string;
  durationMs: number | null;
}

/** One contiguous run of provider reasoning. */
export interface ThinkingActivity {
  type: "thinking";
  key: string;
  text: string;
}

/** A quiet status line: a mode switch, a fallback, a retry. */
export interface StatusActivity {
  type: "status";
  key: string;
  code: string;
  text: string;
}

export type ChatActivityItem = ToolActivity | ThinkingActivity | StatusActivity;

/** One event as the task log carries it; only the fields the reducer reads. */
export interface ActivityEvent {
  seq: number;
  type: string;
  payload?: Record<string, unknown>;
}

/** Characters the contract already bounds; the extra cap keeps a bad server from blowing up a row. */
const MAX_ARGS = 200;
const MAX_SUMMARY = 240;
const MAX_TEXT = 4000;

function string(value: unknown, max = 0): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return max > 0 ? trimmed.slice(0, max) : trimmed;
}

function rawString(value: unknown, max = MAX_TEXT): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function toolKind(value: unknown): ToolKind {
  return typeof value === "string" && TOOL_KINDS.has(value) ? (value as ToolKind) : "other";
}

function duration(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

function resultStatus(ok: unknown): "ok" | "failed" {
  // Only an explicit false is a failure: a backend that omits the field did not say it failed.
  return ok === false ? "failed" : "ok";
}

/** The course build's status codes (`course_build.started`, `course_build.lesson`, ...). */
export const BUILD_CODE_PREFIX = "course_build.";
/** The one timeline row a course build shows; its code, not a status code, names it. */
export const BUILD_ROW_CODE = "course_build";

/** The row's line for a build code: the build is running until it reports a finish. */
export function buildRowText(code: string): string {
  if (code === `${BUILD_CODE_PREFIX}done`) return "Course built";
  if (code === `${BUILD_CODE_PREFIX}cancelled`) return "Course build cancelled";
  return "Building your course";
}

function collapseBuildRow(
  items: ChatActivityItem[],
  seq: number,
  code: string,
): ChatActivityItem[] {
  const row: StatusActivity = {
    type: "status",
    key: `status:${BUILD_ROW_CODE}`,
    code: BUILD_ROW_CODE,
    text: buildRowText(code),
  };
  const index = items.findIndex(item => item.type === "status" && item.code === BUILD_ROW_CODE);
  if (index === -1) return [...items, { ...row, key: `status:${BUILD_ROW_CODE}:${seq}` }];
  const current = items[index] as StatusActivity;
  if (current.text === row.text) return items;
  const copy = [...items];
  copy[index] = { ...current, text: row.text };
  return copy;
}

/**
 * Applies one event to a turn's activity, returning the same array when the
 * event has no row (content, errors, anything unknown). Callers compare
 * identity to know whether the timeline changed.
 */
export function applyActivityEvent(
  items: ChatActivityItem[],
  event: ActivityEvent,
): ChatActivityItem[] {
  const payload = event.payload ?? {};

  switch (event.type) {
    case "tool_call": {
      const name = string(payload.name);
      const label = string(payload.label) || name;
      if (!label) return items;
      const callId = string(payload.call_id) || `call:${event.seq}`;
      return [
        ...items,
        {
          type: "tool",
          key: callId,
          callId,
          name,
          label,
          kind: toolKind(payload.kind),
          args: string(payload.args, MAX_ARGS),
          status: "running",
          summary: "",
          durationMs: null,
        },
      ];
    }

    case "tool_result": {
      const callId = string(payload.call_id);
      const summary = string(payload.summary, MAX_SUMMARY);
      const status = resultStatus(payload.ok);
      const ms = duration(payload.duration_ms);
      const index = callId
        ? items.findIndex(item => item.type === "tool" && item.callId === callId)
        : -1;
      if (index !== -1) {
        const called = items[index] as ToolActivity;
        const copy = [...items];
        copy[index] = {
          ...called,
          status,
          summary: summary || called.summary,
          durationMs: ms ?? called.durationMs,
        };
        return copy;
      }
      // A result with no call in this log still happened: show it as its own
      // finished row rather than dropping the work.
      const name = string(payload.name);
      if (!name && !summary) return items;
      const key = callId || `result:${event.seq}`;
      return [
        ...items,
        {
          type: "tool",
          key,
          callId: key,
          name,
          label: name,
          kind: "other",
          args: "",
          status,
          summary,
          durationMs: ms,
        },
      ];
    }

    case "thinking": {
      const chunk = rawString(payload.text);
      if (!chunk.trim()) return items;
      const last = items[items.length - 1];
      // Chunks of one reasoning run are one block, not one block per token.
      if (last?.type === "thinking") {
        const copy = [...items];
        copy[copy.length - 1] = { ...last, text: (last.text + chunk).slice(0, MAX_TEXT * 4) };
        return copy;
      }
      return [...items, { type: "thinking", key: `thinking:${event.seq}`, text: chunk }];
    }

    case "status": {
      const code = string(payload.code);
      const text = string(payload.text);
      if (!code && !text) return items;
      if (code.startsWith(BUILD_CODE_PREFIX)) {
        // A course build reports many codes. The timeline keeps one compact row for the whole
        // build, updated in place; the build panel carries the detail.
        return collapseBuildRow(items, event.seq, code);
      }
      const last = items[items.length - 1];
      if (last?.type === "status" && last.code === code && last.text === text) return items;
      return [...items, { type: "status", key: `status:${event.seq}`, code, text }];
    }

    default:
      // `content`, `content_delta`, `error`, `ask_user` and unknown types are
      // not timeline rows; the transport handles the answer text itself.
      return items;
  }
}

/** The rows that count as a step: one per tool call. */
export function countSteps(items: ChatActivityItem[]): number {
  return items.reduce((count, item) => (item.type === "tool" ? count + 1 : count), 0);
}

/** `820 ms` / `1.4 s`; empty when the backend sent no duration. */
export function formatDuration(ms: number | null): string {
  if (ms === null) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

/**
 * Reduces a stored event log — the task's own append-only events, or a
 * persisted activity payload — into timeline rows. Anything that is not an
 * event object is skipped, so a view that only carries text yields `[]`.
 */
export function reduceActivityEvents(events: unknown): ChatActivityItem[] {
  if (!Array.isArray(events)) return [];
  return events.reduce<ChatActivityItem[]>((items, event) => {
    if (!event || typeof event !== "object") return items;
    const { seq, type, payload } = event as { seq?: unknown; type?: unknown; payload?: unknown };
    if (typeof type !== "string") return items;
    return applyActivityEvent(items, {
      seq: typeof seq === "number" ? seq : 0,
      type,
      payload: payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {},
    });
  }, []);
}
