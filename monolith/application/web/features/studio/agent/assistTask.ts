/**
 * The AI Assist quiz draft as the panel needs it: the proposal the task staged, the blocks its
 * ops add, and the limit that stopped a draft. Pure readers over server JSON; nothing here
 * fetches, renders or decides.
 *
 * The proposal's `preview` is a summary — the type, a short title and the op order — because an
 * event payload must stay small and a full block is far too large for one. The block content is
 * in the proposal's `ops`, and the panel renders it from there through the learner block
 * renderer. The summary says what changed; the op is the change.
 */

import { PlatformApiError } from "@/shared/api/platform";

/** A staged draft operation, as the proposals endpoint returns it. */
export interface AssistOp {
  op: string;
  id?: string;
  lesson_id?: string;
  block?: unknown;
}

export interface DraftedBlockRow {
  index: number;
  type: string;
  title: string;
}

export interface UpdatedBlockRow {
  blockId: string;
  type: string;
  before: string;
  after: string;
}

export interface RemovedBlockRow {
  blockId: string;
  type: string;
}

/** The block-level change a proposal stages, named but not carried. */
export interface BlocksPreview {
  lessonId: string;
  added: DraftedBlockRow[];
  updated: UpdatedBlockRow[];
  removed: RemovedBlockRow[];
}

export interface AssistProposal {
  id: string;
  status: string;
  /** The revision the ops were staged against; sent as `If-Match` on Keep. */
  baseRevision: number;
  summary: string;
  changes: string[];
  ops: AssistOp[];
  preview: BlocksPreview | null;
}

/** The cap the server applies to each list; the client keeps the same bound. */
export const MAX_DRAFTED_BLOCKS = 50;
const MAX_LINE = 200;

/** Which budget a refusal or a failed run named. */
export type AssistLimit = "tokens" | "cost" | "time" | "calls" | "budget";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown, limit = MAX_LINE): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/** The `blocks` preview inside a proposal's `preview`, or null when it carries none. */
export function readBlocksPreview(value: unknown): BlocksPreview | null {
  const payload = record(value);
  const blocks = record(payload?.blocks ?? payload);
  if (!blocks) return null;
  const lessonId = text(blocks.lesson_id, 64);
  if (!lessonId) return null;
  const added = Array.isArray(blocks.added) ? blocks.added : [];
  const updated = Array.isArray(blocks.updated) ? blocks.updated : [];
  const removed = Array.isArray(blocks.removed) ? blocks.removed : [];
  return {
    lessonId,
    added: added
      .flatMap(row => {
        const item = record(row);
        const index = count(item?.index);
        if (!item || index === null) return [];
        return [{ index, type: text(item.type, 40), title: text(item.title) }];
      })
      .slice(0, MAX_DRAFTED_BLOCKS),
    updated: updated
      .flatMap(row => {
        const item = record(row);
        const blockId = text(item?.block_id, 64);
        if (!item || !blockId) return [];
        return [
          {
            blockId,
            type: text(item.type, 40),
            before: text(item.before),
            after: text(item.after),
          },
        ];
      })
      .slice(0, MAX_DRAFTED_BLOCKS),
    removed: removed
      .flatMap(row => {
        const item = record(row);
        const blockId = text(item?.block_id, 64);
        if (!item || !blockId) return [];
        return [{ blockId, type: text(item.type, 40) }];
      })
      .slice(0, MAX_DRAFTED_BLOCKS),
  };
}

function readOps(value: unknown): AssistOp[] {
  // The `proposal` event counts its ops (`ops: 3`); only the stored view carries the list.
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const op = record(item);
    return op && typeof op.op === "string" ? [op as unknown as AssistOp] : [];
  });
}

/** A proposal from the proposals list or a `proposal` event payload; null without an id. */
export function readAssistProposal(value: unknown): AssistProposal | null {
  const payload = record(value);
  const id = text(payload?.id, 64);
  if (!payload || !id) return null;
  const base = count(payload.base_revision);
  const changes = Array.isArray(payload.changes)
    ? payload.changes.flatMap(line => (typeof line === "string" && line.trim() ? [text(line)] : []))
    : [];
  return {
    id,
    status: text(payload.status, 32) || "pending",
    baseRevision: base ?? 0,
    summary: text(payload.summary, 2000),
    changes: changes.slice(0, 10),
    ops: readOps(payload.ops),
    preview: readBlocksPreview(payload.preview),
  };
}

/** Whether a proposal stages blocks for this lesson: by its preview, else by its ops. */
export function touchesLesson(proposal: AssistProposal, lessonId: string): boolean {
  if (!lessonId) return false;
  if (proposal.preview?.lessonId === lessonId) return true;
  return proposal.ops.some(op => op.op === "add_block" && String(op.lesson_id ?? "") === lessonId);
}

/** The blocks a proposal adds, in op order: the content the preview renders, never the summary. */
export function addedBlocks(proposal: AssistProposal): Record<string, unknown>[] {
  return proposal.ops
    .filter(op => op.op === "add_block")
    .flatMap(op => {
      const block = record(op.block);
      return block ? [block] : [];
    })
    .slice(0, MAX_DRAFTED_BLOCKS);
}

/** The limit a refused start or a failed run named, from its code and details. */
export function limitOf(
  code: string | null | undefined,
  details: Record<string, unknown> | null | undefined = null,
): AssistLimit | null {
  const field = text(details?.field, 40);
  const reason = text(details?.reason, 40);
  switch (code) {
    case "tokens_exhausted":
      return "tokens";
    case "cost_exhausted":
      return "cost";
    case "timed_out":
      return "time";
    case "tool_calls_exhausted":
      return "calls";
    case "budget_exhausted":
      // The loop names the cap it hit when it can: a wall-clock stop, else the budget itself.
      if (reason === "time") return "time";
      if (reason === "tokens") return "tokens";
      if (reason === "tool_calls") return "calls";
      return "budget";
    case "rate_limited":
      // A spend cap names the counter it stopped on (`daily_tokens`, `monthly_cost_usd`).
      if (field.endsWith("_tokens")) return "tokens";
      if (field.includes("cost") || field.endsWith("_usd")) return "cost";
      return "budget";
    default:
      return null;
  }
}

/** The limit a refused request named, when it named one. */
export function limitOfError(caught: unknown): AssistLimit | null {
  if (!(caught instanceof PlatformApiError)) return null;
  return limitOf(caught.code, caught.details);
}

/** A 409 from Keep: the lesson moved on while the draft was staged. */
export function isStaleConflict(caught: unknown): boolean {
  return (
    caught instanceof PlatformApiError &&
    (caught.status === 409 ||
      caught.code === "proposal_stale" ||
      caught.code === "revision_conflict")
  );
}
