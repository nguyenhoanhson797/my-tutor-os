import type { DraftOp } from "./draft/applyOps";

/**
 * Drop zones are boundaries: zone k sits before item k, zone len sits after the
 * last item. move_* removes the item before inserting, so an item moving
 * downward has to lose one slot. Returns the op index, or null when the drop
 * would neither move nor is out of range.
 *
 * Shared by the outline and the block canvas so both lists agree.
 */
export function insertIndex(from: number, zone: number, length: number): number | null {
  if (!Number.isInteger(from) || !Number.isInteger(zone)) return null;
  if (from < 0 || from >= length) return null;
  if (zone < 0 || zone > length) return null;
  if (zone === from || zone === from + 1) return null;
  return zone > from ? zone - 1 : zone;
}

/** A drop into a different list has no removal shift; the zone is the index. */
export function crossListIndex(zone: number, length: number): number | null {
  if (!Number.isInteger(zone) || zone < 0 || zone > length) return null;
  return zone;
}

export function moveBlockOp(
  lesson: { id: string; blocks: { id: string }[] },
  activeId: string,
  zone: number,
): DraftOp[] {
  const from = lesson.blocks.findIndex(block => block.id === activeId);
  if (from < 0) return [];
  const index = insertIndex(from, zone, lesson.blocks.length);
  if (index === null) return [];
  return [{ op: "move_block", id: activeId, lesson_id: lesson.id, index }];
}
