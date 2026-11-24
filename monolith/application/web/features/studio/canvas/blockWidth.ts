import type { BlockType } from "@/shared/contracts/platform";

/** Media and code keep their detail at a wider measure; prose stays at the reading width. */
const WIDE_BLOCKS: ReadonlySet<BlockType> = new Set<BlockType>([
  "image",
  "video",
  "code",
  "diagram",
  "file_embed",
  "flashcards",
]);

/** Max-width class for one canvas block: a text measure, or the wider content measure. */
export function blockWidthClass(type: BlockType): string {
  return WIDE_BLOCKS.has(type) ? "max-w-content-feature" : "max-w-reading";
}
