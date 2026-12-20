/**
 * The call surface the agent activity drawer codes to (memo §5).
 *
 * Agreed with the agent backend in the backend memo (`docs/design/79-agent-activity-drawer.md`,
 * the agent backend PR at 358d6ab), restated in the UI memo's §5:
 *
 * - one store, one envelope: `platform_agent_events` holds `{taskId, seq, type, payload}` for chat
 *   and build alike;
 * - nesting is a walk over `spanId` / `parentSpanId`, not `parentEventId` — two delegations to the
 *   same agent stay two trees;
 * - paging uses an opaque `cursor` (`created_at, task_id, seq`), so the client never synthesises
 *   one;
 * - `kinds` and `q` are server-side filters, and every events page carries a `total` that is the
 *   count matching them (capped, reported as `"5000+"`).
 *
 * Two implementations sit behind this interface: the fixture (tests and the
 * lab harness only) and the HTTP adapter the product shell mounts, which
 * reads today's task-event endpoints and tolerates the contract kinds the
 * parallel backend brief adds. Corrections e1212/e1257 supersede the memo
 * where they conflict: `run.started`/`run.finished` group a run,
 * `agent.started`/`agent.finished` are sub-agents only and only ever nest,
 * there is no `background` mode in v1, and `getRunSummary` carries
 * `tokens`/`cost_usd` beside its counts.
 */

/**
 * The modes v1 knows (correction e1257, superseding the memo): `background`
 * is dropped — no task type maps to it, and v1 invents no tag to keep it.
 */
export type ActivityMode = "chat" | "build" | "teach";

/** The mode filter the drawer offers, in the mock's pill order. */
export const ACTIVITY_MODES: readonly ActivityMode[] = ["chat", "build", "teach"];

export type ActivityStatus = "running" | "done" | "failed" | "cancelled";

/** The kinds an `input` row can carry; the drawer's "inputs" filter. */
export type ActivityInputKind = "chat" | "context" | "memory" | "attachment";

export const ACTIVITY_INPUT_KINDS: readonly ActivityInputKind[] = [
  "chat",
  "context",
  "memory",
  "attachment",
];

export interface ActivitySession {
  /** `coalesce(conversation_id, id)`: constant across a conversation's turns; a build session is its task. */
  id: string;
  mode: ActivityMode;
  /** `"home" | "builder" | "learner" | …`, as the session row carries it. */
  surface?: string;
  title: string | null;
  courseId?: string;
  lessonId?: string;
  /** A build session's own task id for a direct run read; unset for chat/teach sessions. */
  taskId?: string;
  /**
   * The session's active task for the live tail only: scopes the
   * `/agent/tasks/{id}/stream` subscription (and a run summary read), never
   * the session event listing.
   */
  liveTailTaskId?: string;
  startedAt: string;
  endedAt?: string;
  /**
   * The session's own status when the session listing carries one; an
   * adapter that cannot know it omits it rather than guessing from a turn count.
   */
  status?: ActivityStatus;
  /** `turns` is the count of distinct `taskId`s in the session. */
  counts?: { events: number; turns: number };
  /** `min(seq) > 1` in any task: a pruned banner, never a failure. */
  pruned?: boolean;
  /** Only after a `mode.switch`; otherwise the session's mode is the only one. */
  lastMode?: ActivityMode;
}

export interface ActivityToolCall {
  name: string;
  args?: unknown;
  result?: unknown;
  ok?: boolean;
  ms?: number;
}

export interface ActivityEvent {
  /** The store's `task_id`. A conversation's turns each have their own. */
  taskId: string;
  /** Allocated per task, not per session. */
  seq: number;
  /** `created_at`, ISO 8601. */
  at: string;
  /** `course_build.*`, `agent.*`, `tool.*`, … */
  type: string;
  /** The master span equals the task id; every delegation gets a fresh span. */
  spanId: string;
  parentSpanId?: string | null;
  /** Agent key (`tutor`, `orchestrator`, `lesson-writer`) when the event carries one. */
  actor?: string;
  input?: { kind: ActivityInputKind; ref?: string };
  tool?: ActivityToolCall;
  payload?: Record<string, unknown>;
  /** A payload cut by the server's byte limit; the drawer shows that as received. */
  truncated?: boolean;
}

export interface ActivitySessionsPage {
  items: ActivitySession[];
  next?: string;
  truncated?: boolean;
}

export interface ActivityEventsPage {
  items: ActivityEvent[];
  next?: string;
  truncated?: boolean;
  /** The count matching `kinds`/`q`, capped and reported as `"5000+"`. */
  total: number | `${number}+`;
}

/**
 * One run's cold-start numbers (correction e1257): lessons (or one turn)
 * counted, plus the measured usage from its `run.finished` row. `tokens` and
 * `cost_usd` are null until a run has finished and reported them.
 */
export interface ActivityRunSummary {
  status: string;
  total: number;
  done: number;
  failed: number;
  tokens: number | null;
  cost_usd: number | null;
}

export interface ListSessionsQuery {
  mode?: ActivityMode;
  courseId?: string;
  lessonId?: string;
  q?: string;
  limit: number;
  cursor?: string;
}

export interface LoadEventsQuery {
  sessionId: string;
  /** Narrow to one turn of a conversation. */
  taskId?: string;
  /** Upward paging (`created_at, task_id, seq`), opaque to the client. */
  cursor?: string;
  /** Live tail within one task, together with `taskId`. */
  after?: { taskId: string; seq: number };
  limit: number;
  kinds?: readonly string[];
  q?: string;
}

/** The live tail of the current task; the returned function unsubscribes. */
export type SubscribeToEvents = (
  query: { sessionId: string; taskId?: string; after: { seq: number } },
  onEvent: (event: ActivityEvent) => void,
) => () => void;

/**
 * The four async operations the provider injects, plus the subscription. The fixture implements
 * this interface; so will the HTTP adapter, so nothing above it changes when the backend lands.
 */
export interface AgentActivityAdapter {
  listSessions(query: ListSessionsQuery): Promise<ActivitySessionsPage>;
  loadEvents(query: LoadEventsQuery): Promise<ActivityEventsPage>;
  subscribe: SubscribeToEvents;
  getRunSummary(query: { taskId: string }): Promise<ActivityRunSummary>;
}
