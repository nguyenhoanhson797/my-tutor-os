/**
 * The block level of the drawer's grouping (memo §3, item 298): which block
 * a row belongs to, read from the payload scope ids the backend already
 * writes, and how a turn's rows bucket into per-block segments. Kept out of
 * `model.ts` so both files stay inside the repo's file-size budget; the
 * model re-exports `blockOf` for existing callers.
 */

import type { ActivityEvent } from "./adapter";

/** The least a row must carry for block grouping; `model.ActivityRow` satisfies it. */
export interface BlockableRow {
  event: ActivityEvent;
}

const MAX_TEXT = 4000;
const MAX_ID = 120;

function text(value: unknown, max = MAX_TEXT): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * The block a row belongs to, from the stored payload — never a new event
 * type or field of our own (the smallest reading of the memo's
 * `course > block` levels):
 *
 * - `block_id` / `blockId`: the block-scoped tasks' id (`SCOPE_KEYS` in
 *   `tasks.py`, the sessions API scope projection, `assist_block`).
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
export function blockOf(row: BlockableRow): { key: string; title: string } | null {
  const payload =
    row.event.payload && typeof row.event.payload === "object" && !Array.isArray(row.event.payload)
      ? row.event.payload
      : {};
  const course = text(payload.course_id, 80) || text(payload.courseId, 80);
  const prefix = course ? `${course}:` : "";
  const blockId = text(payload.block_id, MAX_ID) || text(payload.blockId, MAX_ID);
  if (blockId) {
    return {
      key: `${prefix}block:${blockId}`,
      title: text(payload.block_title, 200) || text(payload.title, 200) || blockId,
    };
  }
  const lessonId = text(payload.lesson_id, MAX_ID) || text(payload.lessonId, MAX_ID);
  if (lessonId) {
    return {
      key: `${prefix}lesson:${lessonId}`,
      title: text(payload.title, 200) || text(payload.module_title, 200) || lessonId,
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
export function segmentsOf<T extends BlockableRow>(
  rows: readonly T[],
): { key: string | null; title: string | null; rows: T[] }[] {
  const segments: { key: string | null; title: string | null; rows: T[] }[] = [];
  const byKey = new Map<string, { key: string | null; title: string | null; rows: T[] }>();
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
