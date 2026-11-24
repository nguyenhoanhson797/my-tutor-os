/**
 * A change the agent staged for the person to accept, as the `proposal` event
 * carries it. The task row keeps the proposal itself; this is the display copy
 * the chat draws a card from, and the id the accept and discard calls name.
 */

export type ProposalKind = "course_ops" | "create_course" | "path";

export interface ChatProposal {
  /** The proposal's id, which is its task's id. */
  id: string;
  kind: ProposalKind;
  summary: string;
  /** One readable line per change, at most ten. */
  changes: string[];
  /** How many operations the proposal holds. */
  ops: number;
  /** The revision the changes were staged against; sent as `If-Match` on accept. */
  baseRevision: number;
}

const MAX_CHANGES = 10;
const MAX_LINE = 200;

function kindOf(value: unknown): ProposalKind {
  return value === "create_course" || value === "path" ? value : "course_ops";
}

/** The `proposal` event payload as a card, or null when it carries no id to act on. */
export function readProposal(payload: Record<string, unknown> | undefined): ChatProposal | null {
  if (!payload) return null;
  const id = typeof payload.id === "string" ? payload.id.trim() : "";
  if (!id) return null;
  const summary = typeof payload.summary === "string" ? payload.summary.trim() : "";
  const listed = Array.isArray(payload.changes)
    ? payload.changes
        .filter((line): line is string => typeof line === "string" && !!line.trim())
        .map(line => line.trim().slice(0, MAX_LINE))
    : [];
  // An older backend sends only the summary; its lines are joined by "; ".
  const changes = (listed.length ? listed : summary.split("; ").map(line => line.trim()))
    .filter(Boolean)
    .slice(0, MAX_CHANGES);
  const ops = typeof payload.ops === "number" && payload.ops >= 0 ? Math.floor(payload.ops) : changes.length;
  const base = typeof payload.base_revision === "number" ? Math.floor(payload.base_revision) : 0;
  return { id, kind: kindOf(payload.kind), summary, changes, ops, baseRevision: base };
}
