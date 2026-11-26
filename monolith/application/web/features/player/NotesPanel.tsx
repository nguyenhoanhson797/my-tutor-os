"use client";

import { useId } from "react";
import { StickyNote } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Input } from "@/shared/ui/antd";
import { InlineAlert } from "@/shared/ui";
import { blockTitle, type BlockLike } from "@/shared/blocks/blockLabel";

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
 * The private note for one block: text, reflection, bookmark and save. It reads
 * the note of the block it is named for, so one block's note never appears
 * under another's name.
 */
export function BlockNoteEditor({ blockId }: { blockId: string }) {
  const { t } = useTranslation();
  const ids = useId();
  const { noteFor, busy, run, saveNoteFor, editDraft } = useLesson();
  const { note, noteLoading, noteFailed } = noteFor(blockId);
  if (!blockId) return null;

  return (
    <div>
      {noteLoading ? (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {t("Loading private note…")}
        </p>
      ) : null}
      {noteFailed ? (
        <InlineAlert appearance="plain" tone="danger" className="mt-2">
          {t("Your private note could not be loaded.")}
        </InlineAlert>
      ) : null}
      {note ? (
        <div className="mt-2 space-y-2">
          <label htmlFor={`${ids}-note`} className="block text-xs font-label text-foreground">
            {t("Note")}
          </label>
          <Input.TextArea
            id={`${ids}-note`}
            rows={4}
            value={note.text}
            onChange={event =>
              editDraft({
                blockId,
                note: { ...note, text: event.target.value },
              })
            }
          />
          <label htmlFor={`${ids}-reflection`} className="block text-xs font-label text-foreground">
            {t("Reflection")}
          </label>
          <Input.TextArea
            id={`${ids}-reflection`}
            rows={2}
            value={note.reflection}
            onChange={event =>
              editDraft({
                blockId,
                note: { ...note, reflection: event.target.value },
              })
            }
          />
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={note.bookmarked}
              onChange={event =>
                editDraft({
                  blockId,
                  note: { ...note, bookmarked: event.target.checked },
                })
              }
            />
            {t("Bookmark this block")}
          </label>
          <Button
            type="primary"
            block
            disabled={busy}
            onClick={() => void run(() => saveNoteFor(blockId, note.text, note.reflection, note.bookmarked))}
          >
            {t("Save private note")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The Guided rail's notes: the note of the block the learner has in view, named
 * by that block's first words. It follows the reader's block, so there is no
 * block picker and no way to write a note on a block that is not on screen.
 */
export function NotesPanel() {
  const { t } = useTranslation();
  const { blocks, visibleBlockId, blockTypeLabel } = useLesson();
  const block = blocks.find(candidate => candidate.id === visibleBlockId) ?? null;

  return (
    <div>
      <h2 className="flex items-center gap-2 text-sm font-strong text-foreground">
        <StickyNote size={16} aria-hidden="true" className="text-brand-text" />
        {t("Private notes")}
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("Only you can view your notes and reflections.")}
      </p>
      {block ? (
        <div className="mt-3 space-y-2">
          <BlockTitle block={block} typeLabel={blockTypeLabel} />
          <BlockNoteEditor blockId={block.id} />
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">{t("Open a block to add a note")}</p>
      )}
    </div>
  );
}
