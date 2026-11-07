import type { AuthorBlock } from "@/features/platform/contracts";
import type { GrantView } from "./api";
import type { CourseContent } from "./draft/applyOps";
import { BLOCK_LABELS, findBlock } from "./model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

export function listingStateLabel(state: string, t: Translate): string {
  switch (state) {
    case "pending":
      return t("In review");
    case "approved":
      return t("Live in the marketplace");
    case "rejected":
      return t("Rejected");
    case "suspended":
      return t("Suspended");
    case "appealed":
      return t("Under appeal");
    case "removed":
      return t("Removed");
    default:
      return t("Unknown state");
  }
}

export function grantScopeLabel(scope: string, t: Translate): string {
  switch (scope) {
    case "user":
      return t("Specific person");
    case "unlisted":
      return t("Anyone with the link");
    default:
      return t("Shared access");
  }
}

export function grantTargetLabel(grant: GrantView, t: Translate): string {
  if (grant.scope === "unlisted") return t("Anyone with the link");
  if (grant.scope === "user") return t("Specific person");
  return t("Shared access");
}

export function draftReasonLabel(reason: string, t: Translate): string {
  switch (reason) {
    case "not_found":
      return t("The block or lesson no longer exists.");
    case "duplicate_id":
      return t("Two items were given the same identifier.");
    case "invalid_block":
      return t("A block is not valid for its type.");
    case "invalid_index":
      return t("An item was placed at an invalid position.");
    case "invalid_payload":
      return t("An edit was missing required information.");
    default:
      return t("The edit could not be applied.");
  }
}

const MAX_LABEL = 60;

function shorten(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > MAX_LABEL ? `${text.slice(0, MAX_LABEL - 1)}…` : text;
}

/** A readable name for a diff row, never a raw block id. */
export function blockLabel(
  content: CourseContent | null,
  blockId: string,
  fallbackIndex: number,
  t: Translate,
): string {
  const found = findBlock(content, blockId);
  if (!found) return t("Block {{number}}", { number: fallbackIndex + 1 });
  const block = found.block;
  const named = describeBlock(block);
  return named ? shorten(named) : t(BLOCK_LABELS[block.type]);
}

function describeBlock(block: AuthorBlock): string {
  switch (block.type) {
    case "heading":
      return block.data.text;
    case "rich_text":
      return block.data.markdown;
    case "callout":
      return block.data.title || block.data.markdown;
    case "quote":
      return block.data.markdown;
    case "divider":
      return "";
    case "image":
      return block.data.alt;
    case "video":
    case "file_embed":
      return block.data.title;
    case "code":
      return block.data.language;
    case "diagram":
      return block.data.alt ?? "";
    case "reflection":
      return block.data.prompt;
    case "flashcards":
      return block.data.cards[0]?.front ?? "";
    default:
      if (block.type.startsWith("quiz.")) {
        return "prompt" in block.data ? block.data.prompt : "";
      }
      return "";
  }
}
