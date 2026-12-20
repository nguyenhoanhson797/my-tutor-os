/**
 * The product adapter behind `AgentActivityAdapter`: the item 79 activity
 * history endpoints, mapped onto the contract shapes in `adapter.ts`.
 *
 * - `GET /agent/activity/sessions` lists the caller's sessions across chat,
 *   build and teach. A session id is `coalesce(conversation_id, task_id)`: a
 *   chat or lesson conversation is one session across its turns, and a build
 *   with no conversation is its task id.
 * - `GET /agent/activity/sessions/{id}/events` replays one session's events
 *   across its tasks by opaque cursor, with server-side `kinds`/`q` filters.
 *   This is the conversation-scoped read: the old per-task
 *   `/agent/tasks/{id}/events` route cannot read a conversation, whose id is
 *   not a task id.
 * - `GET /agent/tasks/{id}/stream` tails one task live over SSE, and
 *   `GET /agent/tasks/{id}/summary` is `getRunSummary` verbatim.
 *
 * The activity routes are gated by `PLATFORM_AGENT_ACTIVITY_ENABLED` on the
 * API and answer 404 while it is off. `content_delta` chunks are transport
 * for the answer text, not activity; the chat reducer skips them and so does
 * this mapping. Everything else is shown exactly as stored — the server
 * already redacts args and summaries, and this adapter adds no hiding of its
 * own. Every read is the caller's own session (`platformFetch`/`openEventStream`
 * carry it), so another owner's session is the server's 404 and no drawer data
 * crosses accounts.
 */

import { openEventStream, platformFetch } from "@/shared/api/platform";

import type {
  ActivityEvent,
  ActivityInputKind,
  ActivityMode,
  ActivityRunSummary,
  ActivitySession,
  ActivityStatus,
  AgentActivityAdapter,
  ListSessionsQuery,
  LoadEventsQuery,
} from "./adapter";

/** One stored event row as the activity and task endpoints return it. */
export interface StoredTaskEvent {
  seq: number;
  type: string;
  payload?: Record<string, unknown>;
  span_id?: string | null;
  parent_span_id?: string | null;
  created_at?: string;
  /** Present on session-event rows; one session can hold several turns. */
  task_id?: string;
}

interface SessionEventsPage {
  events?: StoredTaskEvent[];
  next_cursor?: string | null;
  truncated?: boolean;
  total?: number | string;
}

interface ActivitySessionRow {
  id: string;
  mode: ActivityMode;
  surface?: string;
  title?: string | null;
  status?: string;
  started_at?: string;
  last_at?: string;
  counts?: { turns?: number; events?: number };
  course_id?: string | null;
  lesson_id?: string | null;
  active_task_id?: string | null;
}

interface SessionsPage {
  sessions?: ActivitySessionRow[];
  next_cursor?: string | null;
}

/** The backend payload kind of an `input` row, in the drawer's filter vocabulary. */
export function inputKindForPayload(kind: unknown): ActivityInputKind | undefined {
  if (typeof kind !== "string") return undefined;
  if (kind === "message" || kind === "chat") return "chat";
  if (kind === "context") return "context";
  if (kind === "memory" || kind === "memory_read" || kind === "memory.read") return "memory";
  if (kind === "attachment") return "attachment";
  return undefined;
}

/**
 * One stored row as one contract event, or null for a row the drawer does
 * not draw (`content_delta` transport chunks). A null span is the master
 * span of its task, as the storage layer documents it.
 */
export function mapTaskEvent(taskId: string, raw: StoredTaskEvent): ActivityEvent | null {
  if (raw.type === "content_delta") return null;
  const effectiveTaskId = raw.task_id ?? taskId;
  const payload = raw.payload ?? {};
  const mapped: ActivityEvent = {
    taskId: effectiveTaskId,
    seq: raw.seq,
    at: raw.created_at ?? "",
    type: raw.type,
    spanId: raw.span_id ?? effectiveTaskId,
    parentSpanId: raw.parent_span_id ?? null,
    payload,
  };
  const actor = payload.agent_key ?? payload.agent;
  if (typeof actor === "string" && actor) mapped.actor = actor;
  if (raw.type === "input") {
    const kind = inputKindForPayload(payload.kind) ?? "context";
    const ref = typeof payload.ref === "string" ? payload.ref : undefined;
    mapped.input = ref ? { kind, ref } : { kind };
  }
  return mapped;
}

/**
 * The drawer filters by row kind, while the events endpoint takes stored
 * event types. `status` carries both run/build rows and plain message rows,
 * so the adapter narrows the server page by `rowKindOf` again after mapping.
 */
const ROW_KIND_EVENT_TYPES: Record<string, readonly string[]> = {
  run: ["run.started", "run.finished", "status"],
  message: [
    "thinking",
    "status",
    "content",
    "ask_user",
    "navigate",
    "error",
    "done",
    "quiz",
    "quiz_result",
  ],
  input: ["input", "remembered"],
  tool: ["tool_call", "tool_result"],
  proposal: ["proposal"],
  "build.lesson": ["status"],
  subagent: ["agent.started", "agent.finished"],
  model: ["model.call"],
};

/** Expand the drawer's row kinds into the event types the server accepts. */
export function eventTypesForKinds(kinds: readonly string[]): string[] {
  const eventTypes: string[] = [];
  for (const kind of kinds) {
    for (const eventType of ROW_KIND_EVENT_TYPES[kind] ?? [kind]) {
      if (!eventTypes.includes(eventType)) eventTypes.push(eventType);
    }
  }
  return eventTypes;
}

/**
 * How many server pages one `kinds`-filtered `loadEvents` call may fetch (the
 * first page plus up to three extra) while counting matching rows client-side,
 * so a filter's latency stays bounded on a long session.
 */
const MAX_FILTER_PAGES = 4;

const SESSION_STATUS: Record<string, ActivityStatus> = {
  queued: "running",
  running: "running",
  succeeded: "done",
  failed: "failed",
  cancelled: "cancelled",
};

function mapSessionRow(row: ActivitySessionRow): ActivitySession {
  const status = row.status ? SESSION_STATUS[row.status] : undefined;
  const counts = row.counts
    ? { events: row.counts.events ?? 0, turns: row.counts.turns ?? 0 }
    : undefined;
  return {
    id: row.id,
    mode: row.mode,
    ...(row.surface ? { surface: row.surface } : {}),
    title: row.title ?? null,
    startedAt: row.started_at ?? "",
    ...(row.last_at ? { endedAt: row.last_at } : {}),
    ...(status ? { status } : {}),
    ...(counts ? { counts } : {}),
    ...(row.course_id ? { courseId: row.course_id } : {}),
    ...(row.lesson_id ? { lessonId: row.lesson_id } : {}),
    // A build's task id is a direct run read; a chat/teach session's active
    // task only scopes the live tail, never its whole-session event listing.
    ...(row.active_task_id && row.mode === "build" ? { taskId: row.active_task_id } : {}),
    ...(row.active_task_id ? { liveTailTaskId: row.active_task_id } : {}),
  };
}

export function createHttpActivityAdapter(): AgentActivityAdapter {
  return {
    async listSessions(query: ListSessionsQuery) {
      const params = new URLSearchParams();
      if (query.mode) params.set("mode", query.mode);
      if (query.courseId) params.set("course_id", query.courseId);
      if (query.lessonId) params.set("lesson_id", query.lessonId);
      const q = query.q?.trim();
      if (q) params.set("q", q);
      if (query.cursor) params.set("cursor", query.cursor);
      params.set("limit", String(query.limit));
      const result = await platformFetch<SessionsPage>(
        `/agent/activity/sessions?${params.toString()}`,
      );
      const rows = Array.isArray(result?.sessions) ? result.sessions : [];
      const nextCursor = result?.next_cursor;
      const next =
        typeof nextCursor === "string" && nextCursor ? nextCursor : undefined;
      return {
        items: rows.map(mapSessionRow),
        ...(next ? { next } : {}),
        truncated: Boolean(next),
      };
    },

    async loadEvents(query: LoadEventsQuery) {
      const taskId = query.after?.taskId ?? query.taskId;
      const kinds = query.kinds;
      const q = query.q?.trim();
      const path = `/agent/activity/sessions/${encodeURIComponent(query.sessionId)}/events`;
      // `after_seq` belongs to the first page only: a continuation page is
      // positioned by the server cursor alone.
      const paramsFor = (cursor: string | undefined, continuation: boolean) => {
        const params = new URLSearchParams();
        params.set("limit", String(query.limit));
        if (cursor) params.set("cursor", cursor);
        if (taskId) params.set("task_id", taskId);
        if (query.after && !continuation) params.set("after_seq", String(query.after.seq));
        if (kinds?.length) params.set("kinds", eventTypesForKinds(kinds).join(","));
        if (q) params.set("q", q);
        return params;
      };

      if (!kinds?.length) {
        const result = await platformFetch<SessionEventsPage>(
          `${path}?${paramsFor(query.cursor, false).toString()}`,
        );
        const rawEvents = Array.isArray(result?.events) ? result.events : [];
        const items = rawEvents
          .map(raw => mapTaskEvent(raw.task_id ?? query.sessionId, raw))
          .filter((event): event is ActivityEvent => event !== null);
        const nextCursor = result?.next_cursor;
        const next =
          typeof nextCursor === "string" && nextCursor ? nextCursor : undefined;
        const rawTotal = result?.total;
        const total: number | `${number}+` =
          typeof rawTotal === "number"
            ? rawTotal
            : typeof rawTotal === "string" && /^\d+\+$/.test(rawTotal)
              ? (rawTotal as `${number}+`)
              : items.length;
        return {
          items,
          ...(next ? { next } : {}),
          truncated: Boolean(result?.truncated) || Boolean(next),
          total,
        };
      }

      // The server filters by stored event types, not the drawer's row kind, so
      // walk its pages until the post-filtered rows fill `limit` or it runs out.
      // Lazy: row model rides the drawer's own chunk, not the shell's.
      const { rowKindOf } = await import("./model");
      const collected: ActivityEvent[] = [];
      let pageCursor = query.cursor;
      let lastNext: string | undefined;
      let exhausted = false;
      for (let fetched = 0; fetched < MAX_FILTER_PAGES; fetched += 1) {
        const result = await platformFetch<SessionEventsPage>(
          `${path}?${paramsFor(pageCursor, fetched > 0).toString()}`,
        );
        const rawEvents = Array.isArray(result?.events) ? result.events : [];
        for (const raw of rawEvents) {
          const event = mapTaskEvent(raw.task_id ?? query.sessionId, raw);
          if (event && kinds.includes(rowKindOf(event))) collected.push(event);
        }
        const nextCursor = result?.next_cursor;
        lastNext = typeof nextCursor === "string" && nextCursor ? nextCursor : undefined;
        if (!lastNext) {
          exhausted = true;
          break;
        }
        if (collected.length >= query.limit) break;
        pageCursor = lastNext;
      }
      // Exhausted: every server row was inspected, so the count is exact.
      // Otherwise it is only a lower bound and more pages remain behind `next`.
      const total: number | `${number}+` = exhausted
        ? collected.length
        : (`${collected.length}+` as `${number}+`);
      return {
        items: collected,
        ...(lastNext && !exhausted ? { next: lastNext } : {}),
        truncated: !exhausted,
        total,
      };
    },

    subscribe(query, onEvent) {
      const taskId = query.taskId ?? query.sessionId;
      if (!taskId) return () => undefined;
      const controller = new AbortController();
      let stopped = false;
      let seenSeq = query.after.seq;
      void (async () => {
        try {
          const response = await openEventStream(
            `/agent/tasks/${encodeURIComponent(taskId)}/stream?after_seq=${query.after.seq}`,
            { signal: controller.signal },
          );
          if (!response.body || stopped) return;
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done || stopped) break;
            buffer += decoder.decode(chunk.value, { stream: true }).replace(/\r/g, "");
            let boundary = buffer.indexOf("\n\n");
            while (boundary !== -1) {
              const frame = buffer.slice(0, boundary);
              buffer = buffer.slice(boundary + 2);
              boundary = buffer.indexOf("\n\n");
              let name = "message";
              const data: string[] = [];
              for (const line of frame.split("\n")) {
                if (!line || line.startsWith(":")) continue;
                const colon = line.indexOf(":");
                const field = colon === -1 ? line : line.slice(0, colon);
                let value = colon === -1 ? "" : line.slice(colon + 1);
                if (value.startsWith(" ")) value = value.slice(1);
                if (field === "event") name = value;
                else if (field === "data") data.push(value);
              }
              if (!data.length || name === "stream_done") continue;
              let raw: StoredTaskEvent;
              try {
                raw = JSON.parse(data.join("\n")) as StoredTaskEvent;
              } catch {
                continue;
              }
              if (typeof raw.seq !== "number" || raw.seq <= seenSeq) continue;
              seenSeq = raw.seq;
              const mapped = mapTaskEvent(taskId, raw);
              if (mapped) onEvent(mapped);
            }
          }
          await reader.cancel().catch(() => undefined);
        } catch {
          // A cut stream is a pause, not a failure: the drawer refreshes by
          // reloading the session, exactly as its polling fallback would.
        }
      })();
      return () => {
        stopped = true;
        controller.abort();
      };
    },

    async getRunSummary(query: { taskId: string }): Promise<ActivityRunSummary> {
      const result = await platformFetch<ActivityRunSummary>(
        `/agent/tasks/${encodeURIComponent(query.taskId)}/summary`,
      );
      return {
        status: typeof result?.status === "string" ? result.status : "running",
        total: typeof result?.total === "number" ? result.total : 0,
        done: typeof result?.done === "number" ? result.done : 0,
        failed: typeof result?.failed === "number" ? result.failed : 0,
        tokens: typeof result?.tokens === "number" ? result.tokens : null,
        cost_usd: typeof result?.cost_usd === "number" ? result.cost_usd : null,
      };
    },
  };
}
