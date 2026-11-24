/**
 * A change the agent staged for the person to accept, as the `proposal` event carries it, and what
 * the card draws once it is decided. The task row keeps the proposal itself; this is the display
 * copy the chat draws from, and the id the accept and discard calls name. The same shape comes back
 * on a reload, so a card is drawn the same whether it was live or stored.
 */

export type ProposalKind = "course_ops" | "create_course" | "path";

export type TargetKind = "course" | "path";

/** The course or path an accepted proposal made or changed. */
export interface ProposalTarget {
  kind: TargetKind;
  id: string;
  title: string;
  action: "created" | "updated";
  /** Set when an accept edited exactly one lesson of a course: the builder opens on it. */
  lessonId?: string;
}

export interface ProposalOutlineModule {
  title: string;
  lessons: string[];
}

export interface ProposalFieldChange {
  scope: "course" | "module" | "lesson";
  field: string;
  before: string;
  after: string;
}

/** What the change looks like: a new course's outline, a path's courses before and after, or a field edit. */
export type ProposalPreview =
  | { kind: "outline"; modules: ProposalOutlineModule[] }
  | { kind: "courses"; before: string[]; after: string[] }
  | { kind: "fields"; fields: ProposalFieldChange[] };

export interface ChatProposal {
  /** The proposal's id, which is its task's id. */
  id: string;
  kind: ProposalKind;
  /** `pending` until decided. An accepted proposal is drawn as its result. */
  status: string;
  summary: string;
  /** One readable line per change, at most ten. */
  changes: string[];
  /** How many operations the proposal holds. */
  ops: number;
  /** The revision the changes were staged against; sent as `If-Match` on accept. */
  baseRevision: number;
  preview: ProposalPreview | null;
  /** Set once the proposal is accepted: what it made or changed. */
  target: ProposalTarget | null;
  /** The background build an accept started for a new course, when the server kept its id. */
  buildTaskId: string | null;
}

const MAX_CHANGES = 10;
const MAX_LINE = 200;
const MAX_TITLE = 200;
const MAX_LESSONS = 20;
const SCOPES = ["course", "module", "lesson"] as const;

function kindOf(value: unknown): ProposalKind {
  return value === "create_course" || value === "path" ? value : "course_ops";
}

function trimmed(value: unknown, limit: number): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function lines(value: unknown, limit = MAX_LINE): string[] {
  return Array.isArray(value)
    ? value.flatMap(item => (typeof item === "string" && item.trim() ? [trimmed(item, limit)] : []))
    : [];
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** The `preview` a proposal carries, or null when it has none the card can draw. */
export function readPreview(value: unknown): ProposalPreview | null {
  const payload = record(value);
  if (!payload) return null;
  if (Array.isArray(payload.outline)) {
    const modules = payload.outline.flatMap(item => {
      const outlined = record(item);
      if (!outlined) return [];
      return [
        {
          title: trimmed(outlined.title, MAX_TITLE),
          lessons: lines(outlined.lessons).slice(0, MAX_LESSONS),
        },
      ];
    });
    return modules.length ? { kind: "outline", modules } : null;
  }
  if (Array.isArray(payload.before) || Array.isArray(payload.after)) {
    return {
      kind: "courses",
      before: lines(payload.before, MAX_TITLE),
      after: lines(payload.after, MAX_TITLE),
    };
  }
  if (Array.isArray(payload.fields)) {
    const fields = payload.fields.flatMap(row => {
      const change = record(row);
      const scope = SCOPES.find(known => known === change?.scope);
      if (!change || !scope) return [];
      return [
        {
          scope,
          field: trimmed(change.field, 40),
          before: trimmed(change.before, MAX_LINE),
          after: trimmed(change.after, MAX_LINE),
        },
      ];
    });
    return fields.length ? { kind: "fields", fields } : null;
  }
  return null;
}

/** An accepted course or path, from the accept response or a stored proposal; null when it has none. */
export function readTarget(value: unknown): ProposalTarget | null {
  const target = record(value);
  if (!target) return null;
  const kind = target.kind === "course" || target.kind === "path" ? target.kind : null;
  const id = trimmed(target.id, 80);
  if (!kind || !id) return null;
  const lessonId = kind === "course" ? trimmed(target.lesson_id, 80) : "";
  return {
    kind,
    id,
    title: trimmed(target.title, MAX_TITLE),
    action: target.action === "created" ? "created" : "updated",
    ...(lessonId ? { lessonId } : {}),
  };
}

/** The background build a new course starts on accept, when the server reports one. */
export function readBuildTaskId(response: unknown): string | null {
  const build = record(record(response)?.build);
  const taskId = trimmed(build?.task_id, 80);
  return taskId || null;
}

/** The `proposal` event payload as a card, or null when it carries no id to act on. */
export function readProposal(payload: Record<string, unknown> | undefined): ChatProposal | null {
  if (!payload) return null;
  const id = typeof payload.id === "string" ? payload.id.trim() : "";
  if (!id) return null;
  const summary = typeof payload.summary === "string" ? payload.summary.trim() : "";
  const listed = lines(payload.changes);
  // An older backend sends only the summary; its lines are joined by "; ".
  const changes = (listed.length ? listed : summary.split("; ").map(line => line.trim()))
    .filter(Boolean)
    .slice(0, MAX_CHANGES);
  const ops =
    typeof payload.ops === "number" && payload.ops >= 0 ? Math.floor(payload.ops) : changes.length;
  const base = typeof payload.base_revision === "number" ? Math.floor(payload.base_revision) : 0;
  return {
    id,
    kind: kindOf(payload.kind),
    status: typeof payload.status === "string" && payload.status ? payload.status : "pending",
    summary,
    changes,
    ops,
    baseRevision: base,
    preview: readPreview(payload.preview),
    target: readTarget(payload.target),
    buildTaskId: readBuildTaskId(payload),
  };
}
