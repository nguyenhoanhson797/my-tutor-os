import type { LearnerBlock } from "@/shared/contracts/platform";
import { blockText, titleFromText, type BlockLike } from "@/shared/blocks/blockLabel";

/**
 * The lesson map: the lesson's blocks grouped under the heading that introduces
 * them, each row labelled with the block's own words. It is a pure function of
 * the blocks and the type-label callback, so the same list feeds the Guided
 * face's left column and the "Lesson context" drawer.
 *
 * Labels reuse the shared `blockTitle` rule, so a row reads the same as the
 * note card and the studio diff beside it.
 */

export interface LessonMapRow {
  blockId: string;
  type: string;
  /** The block's own first words, or its type when it carries no text at all. */
  label: string;
  /** True only for the type fallback: the block has no text to say. */
  typeOnly: boolean;
}

export interface LessonMapGroup {
  /** The heading block that titles this group, or null for the blocks before the first heading. */
  id: string | null;
  title: string;
  rows: LessonMapRow[];
}

function firstLine(text: string): string {
  return text.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? "";
}

/**
 * The text a map row should read. Most types share the block label rule; a
 * code block names its first line, an image falls back to its caption, and a
 * diagram to its source.
 */
function rowText(block: LearnerBlock): string {
  switch (block.type) {
    case "code":
      return firstLine(block.data.code);
    case "image":
      return block.data.alt?.trim() || block.data.caption?.trim() || "";
    case "diagram":
      return block.data.alt?.trim() || firstLine(block.data.source);
    default:
      return blockText(block as BlockLike);
  }
}

/** A block's row label. Falls back to its type only when the block says nothing. */
export function blockLabel(
  block: LearnerBlock,
  typeLabel: (type: string) => string,
): Pick<LessonMapRow, "label" | "typeOnly"> {
  const label = titleFromText(rowText(block));
  return label ? { label, typeOnly: false } : { label: typeLabel(block.type), typeOnly: true };
}

/**
 * Groups the lesson under its headings. Blocks before the first heading form a
 * first group; a heading's own text becomes the group title, so the heading is
 * not repeated as a row. Nothing is filtered: a block whose text reads like
 * filler still gets its row.
 */
export function buildLessonMap({
  blocks,
  typeLabel,
  startLabel,
}: {
  blocks: LearnerBlock[];
  typeLabel: (type: string) => string;
  startLabel: string;
}): LessonMapGroup[] {
  const groups: LessonMapGroup[] = [];
  let current: LessonMapGroup | null = null;

  for (const block of blocks) {
    if (block.type === "heading") {
      // The heading's own text is the group title; the CSS truncates long ones.
      const title = block.data.text.trim() || typeLabel("heading");
      current = { id: block.id, title, rows: [] };
      groups.push(current);
      continue;
    }
    if (!current) {
      current = { id: null, title: startLabel, rows: [] };
      groups.push(current);
    }
    current.rows.push({ blockId: block.id, type: block.type, ...blockLabel(block, typeLabel) });
  }

  // An empty "before the first heading" group is a position, not content.
  return groups.filter(group => group.id !== null || group.rows.length > 0);
}

/** The group a scroll/reveal position belongs to: its row, or the heading it introduces. */
export function activeGroupKey(groups: LessonMapGroup[], blockId: string): string | undefined {
  const group = groups.find(
    item => item.id === blockId || item.rows.some(row => row.blockId === blockId),
  );
  return group ? (group.id ?? "start") : undefined;
}
