"use client";

import { useEffect, useId, useRef, useState } from "react";
import { StickyNote, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { blockTitle, type BlockLike } from "@/shared/blocks/blockLabel";

import { BlockNoteEditor } from "./NotesPanel";
import { useLesson } from "./useLessonSession";

/** A block's type as a small tag, then its first words as the name. */
export function BlockTitle({
  block,
  typeLabel,
}: {
  block: BlockLike;
  typeLabel: (type: string) => string;
}) {
  const title = blockTitle(block);
  return (
    <p className="flex min-w-0 items-center gap-2 text-sm font-strong text-foreground">
      <span className="shrink-0 rounded-control bg-muted px-1.5 py-0.5 text-size-micro font-label text-muted-foreground">
        {typeLabel(block.type)}
      </span>
      {title ? <span className="min-w-0 truncate">{title}</span> : null}
    </p>
  );
}

/**
 * The private-note affordance for one lesson block. The button sits on the
 * block; it opens a small card anchored under it that edits this block's note
 * and nothing else. Escape, the close button or a click elsewhere dismisses it.
 */
export function BlockNote({ block }: { block: BlockLike & { id: string } }) {
  const { t } = useTranslation();
  const { blockTypeLabel, selectBlock } = useLesson();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const cardId = useId();
  const title = blockTitle(block) || blockTypeLabel(block.type);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function toggle() {
    if (!open) selectBlock(block.id);
    setOpen(!open);
  }

  return (
    <div ref={wrap} className="absolute right-2 top-2 z-10">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={cardId}
        aria-label={t("Private note on {{title}}", { title })}
        onClick={toggle}
        className="inline-flex size-8 items-center justify-center rounded-control border border-border bg-card text-muted-foreground shadow-card transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <StickyNote size={15} aria-hidden="true" />
      </button>
      {open ? (
        <section
          id={cardId}
          aria-label={t("Private note")}
          className="absolute right-0 top-10 w-80 max-w-[90vw] rounded-card border border-border bg-card p-panel shadow-popover"
        >
          <div className="mb-2 flex items-start justify-between gap-2">
            <BlockTitle block={block} typeLabel={blockTypeLabel} />
            <button
              type="button"
              aria-label={t("Close note")}
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-control text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          <BlockNoteEditor blockId={block.id} />
        </section>
      ) : null}
    </div>
  );
}
