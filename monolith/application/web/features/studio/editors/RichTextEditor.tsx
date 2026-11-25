"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useCreateBlockNote, BlockNoteViewRaw } from "@blocknote/react";
import "@blocknote/core/style.css";
import { useTranslation } from "react-i18next";
import type { RichTextFormatTarget } from "../toolbar/format-context";
import { useRichTextFormat } from "../toolbar/format-context";
import { blocksToMarkdown, markdownToBlocks, roundTripMarkdown } from "./richText";

export interface RichTextEditorProps {
  value: string;
  onChange: (markdown: string) => void;
}

/** The selection rect inside `container`, or the container's own box. */
function anchorFor(container: HTMLElement | null): DOMRect | null {
  if (!container) return null;
  const selection = typeof window === "undefined" ? null : window.getSelection();
  if (selection && selection.rangeCount > 0) {
    const range = selection.getRangeAt(0);
    if (container.contains(range.startContainer)) {
      const rects = range.getClientRects();
      const rect = rects.length > 0 ? rects[0] : range.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) return rect as DOMRect;
    }
  }
  return container.getBoundingClientRect();
}

/**
 * BlockNote for rich_text blocks only (spec C5). Markdown goes in through
 * tryParseMarkdownToBlocks and comes back through blocksToMarkdownLossy, then
 * through the shared sanitizer. The editor registers its formatting actions
 * (and where the floating bar should sit) only while focused, so the bar never
 * edits a different block's editor.
 */
export function RichTextEditor({ value, onChange }: RichTextEditorProps) {
  const { t } = useTranslation();
  const { register } = useRichTextFormat();
  const initial = markdownToBlocks(value) ?? [{ type: "paragraph", content: "" }];
  const editor = useCreateBlockNote({ initialContent: initial });
  const box = useRef<HTMLDivElement>(null);
  const last = useRef(value);
  const focused = useRef(false);
  const syncing = useRef(false);
  const [status, setStatus] = useState("");

  // The draft is the source of truth. When it changes underneath the editor
  // (undo, reload, a metadata save) show the new value, but never overwrite
  // what the author is typing in this surface.
  useEffect(() => {
    if (focused.current || value === last.current) return;
    const parsed = markdownToBlocks(value);
    if (!parsed) return;
    syncing.current = true;
    last.current = value;
    editor.replaceBlocks(
      editor.document,
      parsed.length > 0 ? parsed : [{ type: "paragraph", content: "" }],
    );
    syncing.current = false;
  }, [editor, value]);

  const target: RichTextFormatTarget = {
    bold: () => editor.toggleStyles({ bold: true }),
    italic: () => editor.toggleStyles({ italic: true }),
    underline: () => editor.toggleStyles({ underline: true }),
    strike: () => editor.toggleStyles({ strike: true }),
    code: () => editor.toggleStyles({ code: true }),
    bulletList: () => toggleList(editor, "bulletListItem"),
    numberedList: () => toggleList(editor, "numberedListItem"),
    link: url => editor.createLink(url),
  };

  // Reads the live selection, so the bar can follow the caret without a
  // registration on every keystroke.
  const anchor = useCallback(() => anchorFor(box.current), []);

  return (
    <div
      ref={box}
      className="rounded-control border border-border bg-card p-2"
      onFocus={() => {
        focused.current = true;
        register({ target, anchor });
      }}
      onBlur={() => {
        // The bar dismisses itself when focus or the pointer leaves the text
        // surface, so moving to the bar or its menus keeps this registration.
        focused.current = false;
      }}
    >
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
      <BlockNoteViewRaw
        editor={editor}
        theme="light"
        onChange={() => {
          const markdown = blocksToMarkdown(editor.document);
          if (markdown === undefined) return;
          const safe = roundTripMarkdown(markdown);
          if (safe === last.current) return;
          last.current = safe;
          if (syncing.current) return;
          setStatus(t("Rich text updated"));
          onChange(safe);
        }}
        aria-label={t("Rich text editor")}
      />
    </div>
  );
}

type Editor = ReturnType<typeof useCreateBlockNote>;

function toggleList(editor: Editor, type: "bulletListItem" | "numberedListItem") {
  const block = editor.getTextCursorPosition().block;
  editor.updateBlock(block, {
    type: block.type === type ? "paragraph" : type,
  } as Parameters<Editor["updateBlock"]>[1]);
}
