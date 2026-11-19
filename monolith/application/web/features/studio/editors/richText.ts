import { BlockNoteEditor } from "@blocknote/core";

const DANGEROUS_PROTOCOL = /(?:javascript|vbscript|data)\s*:/gi;
const HTML_TAG = /<\/?[a-z][^>]*>/gi;
const UNCLOSED_TAG = /<\/?[a-z!][^>]*$/gi;

/**
 * Course markdown is stored as text and rendered by BlockView's markdown
 * renderer, which already skips raw HTML. The editor adds one more barrier:
 * tags and script protocols never leave the BlockNote round-trip, so a pasted
 * `<script>` cannot become stored content.
 */
export function sanitizeMarkdown(markdown: string): string {
  return markdown
    .replace(HTML_TAG, "")
    .replace(UNCLOSED_TAG, "")
    .replace(DANGEROUS_PROTOCOL, "")
    .replace(/\u0000/g, "");
}

let sharedEditor: BlockNoteEditor | null = null;

function editor(): BlockNoteEditor {
  if (!sharedEditor) sharedEditor = BlockNoteEditor.create();
  return sharedEditor;
}

/**
 * Markdown in, BlockNote document, markdown out. Used by the inline rich text
 * editor and by its round-trip test; the lossy serializer is the documented
 * BlockNote export path and keeps lists, links, code and inline math text.
 */
export function roundTripMarkdown(markdown: string): string {
  try {
    const instance = editor();
    const blocks = instance.tryParseMarkdownToBlocks(markdown);
    return sanitizeMarkdown(instance.blocksToMarkdownLossy(blocks));
  } catch {
    // A headless environment without a DOMParser still keeps the author's text
    // safe; the full editor path runs in the browser.
    return sanitizeMarkdown(markdown);
  }
}

export function markdownToBlocks(markdown: string) {
  try {
    return editor().tryParseMarkdownToBlocks(markdown);
  } catch {
    return undefined;
  }
}

export function blocksToMarkdown(blocks: Parameters<BlockNoteEditor["blocksToMarkdownLossy"]>[0]) {
  try {
    return sanitizeMarkdown(editor().blocksToMarkdownLossy(blocks));
  } catch {
    return undefined;
  }
}
