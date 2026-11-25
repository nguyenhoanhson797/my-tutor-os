/**
 * A block's name wherever a block is listed or labelled: the first few words of
 * its own text, so a reader sees "Photosynthesis turns light into…" rather than
 * a bare "Text". The block type stays available as a small tag beside it.
 *
 * Shared by the learner lesson (note card, dock, pickers) and the studio's
 * release diff. Loose on purpose: it reads `data` by key and never trusts shape.
 */

export const BLOCK_TITLE_WORDS = 6;

/** Caps CJK or unspaced text, where "six words" can be a whole paragraph. */
const MAX_TITLE_CHARS = 72;

export type BlockLike = { type: string; data: Record<string, unknown> };

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The block's own text before trimming: a heading, prose, a question, a card. */
export function blockText(block: BlockLike): string {
  const { data } = block;
  switch (block.type) {
    case "heading":
      return text(data.text);
    case "rich_text":
    case "quote":
      return text(data.markdown);
    case "callout":
      return text(data.title) || text(data.markdown);
    case "image":
    case "diagram":
      return text(data.alt);
    case "video":
    case "file_embed":
      return text(data.title);
    case "code":
      return text(data.language);
    case "reflection":
      return text(data.prompt);
    case "flashcards": {
      const first = Array.isArray(data.cards) ? (data.cards[0] as unknown) : undefined;
      return first && typeof first === "object" ? text((first as { front?: unknown }).front) : "";
    }
    default:
      return block.type.startsWith("quiz.") ? text(data.prompt) : "";
  }
}

/** Strips the markdown marks that would show as noise in a one-line label. */
function plain(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*#>~|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The first {@link BLOCK_TITLE_WORDS} words of a text, with an ellipsis when
 * there is more. Empty when there is no text.
 */
export function titleFromText(value: string, words = BLOCK_TITLE_WORDS): string {
  const full = plain(value);
  if (!full) return "";
  const parts = full.split(" ");
  let title = parts.length > words ? parts.slice(0, words).join(" ") : full;
  if (title.length > MAX_TITLE_CHARS) title = title.slice(0, MAX_TITLE_CHARS).trimEnd();
  return title === full ? full : `${title}…`;
}

/**
 * The first {@link BLOCK_TITLE_WORDS} words of the block's text, with an
 * ellipsis when there is more. Empty when the block has no text of its own.
 */
export function blockTitle(block: BlockLike, words = BLOCK_TITLE_WORDS): string {
  return titleFromText(blockText(block), words);
}

/** The label to show: the title when the block has text, else its type name. */
export function blockLabel(block: BlockLike, typeLabel: (type: string) => string): string {
  return blockTitle(block) || typeLabel(block.type);
}
