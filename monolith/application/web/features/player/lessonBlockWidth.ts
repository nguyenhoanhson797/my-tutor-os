import type { BlockType } from "@/shared/contracts/platform";

/**
 * Media and code keep their detail at the wider content measure; prose and
 * practice stay at the reading measure. Mirrors the builder canvas rule so a
 * lesson reads the same in the editor and in the player.
 */
const WIDE_BLOCKS: ReadonlySet<BlockType> = new Set<BlockType>([
  "image",
  "video",
  "code",
  "diagram",
  "file_embed",
  "flashcards",
]);

/** Max-width class for one learner block inside the lesson sheet. */
export function lessonBlockWidthClass(type: BlockType): string {
  return WIDE_BLOCKS.has(type) ? "max-w-content-feature" : "max-w-reading";
}
