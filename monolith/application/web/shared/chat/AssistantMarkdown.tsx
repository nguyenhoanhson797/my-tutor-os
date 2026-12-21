"use client";

import { LazyMarkdown } from "@/shared/blocks/DeferredMarkdown";

import { streamingMarkdown } from "./streamingMarkdown";

/**
 * The style of assistant prose in a chat bubble. LearnerMarkdown already owns
 * the element policy (raw HTML skipped, allow-listed elements, safeUrl links);
 * this only gives the elements it emits the spacing and code surfaces a chat
 * needs, since chat text does not sit in `.prose`.
 */
const CHAT_MARKDOWN = [
  "min-w-0 whitespace-normal break-words",
  "[&_p]:my-1 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0",
  "[&_ol]:my-2 [&_ul]:my-2 [&_li]:my-0.5",
  "[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-control [&_pre]:border [&_pre]:border-border [&_pre]:bg-background [&_pre]:p-3 [&_pre]:text-xs",
  "[&_code]:rounded-chip [&_code]:bg-background [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono",
  "[&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_a]:text-brand-text [&_a]:underline [&_a]:underline-offset-2",
  "[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground",
  "[&_hr]:my-2 [&_hr]:border-border",
].join(" ");

/**
 * Assistant prose in a chat surface, drawn with the same Markdown policy as
 * lesson content (LearnerMarkdown) through the same lazy chunk, so a chat route
 * does not carry react-markdown until an answer needs it.
 *
 * `streaming` marks a turn that is still arriving: the half-typed construct at
 * the end is completed before parsing (streamingMarkdown) so raw `**` or
 * backticks never flash. The Suspense fallback is the answer's plain words, so
 * a held renderer chunk still shows what was said.
 */
export function AssistantMarkdown({
  text,
  streaming = false,
}: {
  text: string;
  streaming?: boolean;
}) {
  if (!text) return null;
  return (
    <div className={CHAT_MARKDOWN}>
      <LazyMarkdown text={streaming ? streamingMarkdown(text) : text} plainText={text} />
    </div>
  );
}
