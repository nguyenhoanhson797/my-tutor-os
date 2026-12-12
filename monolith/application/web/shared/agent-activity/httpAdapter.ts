/**
 * The product adapter behind `AgentActivityAdapter`: today's owner-only
 * task endpoints, mapped onto the contract shapes in `adapter.ts`.
 *
 * What exists over HTTP today (backend unchanged in this slice):
 *
 * - `GET /agent/home/conversations` lists the chat sessions the picker
 *   offers. There is no sessions listing for build or teach yet, so
 *   `listSessions` answers those modes honestly empty; a build or teach run
 *   is still opened by task (or by course, resolved to its latest build).
 * - `GET /agent/tasks/{id}/events` replays one task's stored log by seq
 *   cursor, and `GET /agent/tasks/{id}/stream` tails it live over SSE. Both
 *   exclude the internal telemetry kinds (`run.*`, `model.call`, `input`,
 *   `agent.*`) today, so those rows render when the backend exposes them
 *   and are never synthesised here: no run row is derived from the task row,
 *   and a chat conversation whose turn ids the API does not return loads as
 *   an error rather than as invented events.
 * - `GET /agent/tasks/{id}/summary` is `getRunSummary` verbatim.
 *
 * `content_delta` chunks are transport for the answer text, not activity;
 * the chat reducer skips them and so does this mapping. Everything else is
 * shown exactly as stored — the server already redacts args and summaries,
 * and this adapter adds no hiding of its own. Every read is the caller's
 * own session (`platformFetch`/`openEventStream` carry it), so another
 * owner's task is the server's 404 and no drawer data crosses accounts.
 */

import { openEventStream, platformFetch } from "@/shared/api/platform";

import type {
  ActivityEvent,
  ActivityInputKind,
  ActivityMode,
  ActivityRunSummary,
  ActivitySession,
  AgentActivityAdapter,
  ListSessionsQuery,
  LoadEventsQuery,
} from "./adapter";

/** One stored event row as `GET /agent/tasks/{id}/events` returns it. */
export interface StoredTaskEvent {
  seq: number;
  type: string;
  payload?: Record<string, unknown>;
  span_id?: string | null;
  parent_span_id?: string | null;
  created_at?: string;
}

interface EventsPage {
  events?: StoredTaskEvent[];
  next_seq?: number;
  done?: boolean;
}

interface HomeConversationRow {
  id: string;
  created_at: string;
  last_message_at: string | null;
  title: string;
  turns: number;
}

/** The events endpoint's own page cap; the adapter reads at most this many pages. */
const FETCH_PAGE_LIMIT = 200;
const MAX_PAGES = 25;
const HOME_LIST_LIMIT = 50;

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
  const payload = raw.payload ?? {};
  const mapped: ActivityEvent = {
    taskId,
    seq: raw.seq,
    at: raw.created_at ?? "",
    type: raw.type,
    spanId: raw.span_id ?? taskId,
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

/** Base64url offset cursors, so the drawer never synthesises its own. */
function encodeCursor(offset: number): string {
  const raw = `http:${offset}`;
  if (typeof btoa === "function") {
    return btoa(raw).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  }
  return raw;
}

function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  try {
    const raw =
      typeof atob === "function" ? atob(cursor.replaceAll("-", "+").replaceAll("_", "/")) : cursor;
    const value = Number.parseInt(raw.replace("http:", ""), 10);
    return Number.isFinite(value) && value >= 0 ? value : 0;
  } catch {
    return 0;
  }
}

function matchesQuery(event: ActivityEvent, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  const hay = [event.type, event.actor ?? "", JSON.stringify(event.payload ?? {})]
    .join(" ")
    .toLowerCase();
  return hay.includes(needle);
}

export function createHttpActivityAdapter(): AgentActivityAdapter {
  async function fetchTaskEvents(
    taskId: string,
    afterSeq: number,
  ): Promise<{ events: ActivityEvent[]; truncated: boolean }> {
    const events: ActivityEvent[] = [];
    let cursor = afterSeq;
    let truncated = false;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = await platformFetch<EventsPage>(
        `/agent/tasks/${encodeURIComponent(taskId)}/events?after_seq=${cursor}&limit=${FETCH_PAGE_LIMIT}`,
      );
      const batch = Array.isArray(result?.events) ? result.events : [];
      for (const raw of batch) {
        const mapped = mapTaskEvent(taskId, raw);
        if (mapped) events.push(mapped);
      }
      const next = typeof result?.next_seq === "number" ? result.next_seq : cursor;
      if (next <= cursor) break;
      cursor = next;
      if (result?.done !== false) break;
      if (page === MAX_PAGES - 1) truncated = true;
    }
    return { events, truncated };
  }

  async function resolveTaskId(query: LoadEventsQuery): Promise<string | null> {
    if (query.taskId) return query.taskId;
    if (query.after) return query.after.taskId;
    try {
      const result = await platformFetch<{ build: { id?: string } | null }>(
        `/agent/courses/${encodeURIComponent(query.sessionId)}/build`,
      );
      if (result?.build?.id) return result.build.id;
    } catch {
      // Not a course with a build: fall through to treating the id as a task.
    }
    return query.sessionId;
  }

  return {
    async listSessions(query: ListSessionsQuery) {
      const mode: ActivityMode | undefined = query.mode;
      // Only chat has a listing today; build/teach answer empty until the
      // sessions API lands. The picker shows that as no sessions, honestly.
      if (mode && mode !== "chat") return { items: [], truncated: false };
      const result = await platformFetch<{ items: HomeConversationRow[] }>(
        `/agent/home/conversations?limit=${HOME_LIST_LIMIT}`,
      );
      const rows = Array.isArray(result?.items) ? result.items : [];
      const sessions: ActivitySession[] = rows.map(row => ({
        id: row.id,
        mode: "chat" as const,
        surface: "home",
        title: row.title || null,
        startedAt: row.created_at,
        ...(row.last_message_at ? { endedAt: row.last_message_at } : {}),
      }));
      const needle = (query.q ?? "").trim().toLowerCase();
      const filtered = needle
        ? sessions.filter(session =>
            `${session.title ?? ""} ${session.id}`.toLowerCase().includes(needle),
          )
        : sessions;
      const offset = decodeCursor(query.cursor);
      const limit = Math.max(1, query.limit);
      const items = filtered.slice(offset, offset + limit);
      const nextOffset = offset + limit;
      const next = nextOffset < filtered.length ? encodeCursor(nextOffset) : undefined;
      return { items, ...(next ? { next } : {}), truncated: Boolean(next) };
    },

    async loadEvents(query: LoadEventsQuery) {
      const taskId = await resolveTaskId(query);
      if (!taskId) return { items: [], truncated: false, total: 0 };
      const afterSeq = query.after?.seq ?? 0;
      // A course id with no build resolves above to itself and 404s as a
      // task; that error surfaces, never an invented empty log.
      const fetched = await fetchTaskEvents(taskId, afterSeq);
      let events = fetched.events;
      if (query.kinds?.length) {
        // Lazy: the row model rides the drawer's own chunk, not the shell's,
        // so filtering by kind costs no route budget until the drawer opens.
        const { rowKindOf } = await import("./model");
        const kinds = query.kinds;
        events = events.filter(event => kinds.includes(rowKindOf(event)));
      }
      const q = (query.q ?? "").trim();
      if (q) events = events.filter(event => matchesQuery(event, q));
      const offset = query.after ? 0 : decodeCursor(query.cursor);
      const limit = Math.max(1, query.limit);
      const items = events.slice(offset, offset + limit);
      const nextOffset = offset + limit;
      const next = nextOffset < events.length ? encodeCursor(nextOffset) : undefined;
      return {
        items,
        ...(next ? { next } : {}),
        truncated: Boolean(next) || fetched.truncated,
        total: events.length,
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
