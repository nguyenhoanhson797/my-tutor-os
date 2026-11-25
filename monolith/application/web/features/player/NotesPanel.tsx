"use client";

import { useId } from "react";
import { StickyNote } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Input } from "@/shared/ui/antd";
import { InlineAlert } from "@/shared/ui";
import { blockLabel } from "@/shared/blocks/blockLabel";

import { useLesson } from "./useLessonSession";

/**
 * The private note for one block: text, reflection, bookmark and save. It shows
 * only for the block the session has selected, which is the block whose note
 * card was opened, so one block's note never appears under another's name.
 */
export function BlockNoteEditor({ blockId }: { blockId: string }) {
  const { t } = useTranslation();
  const ids = useId();
  const { selectedBlock, note, noteLoading, noteFailed, busy, run, saveNote, editDraft } =
    useLesson();
  if (!blockId || selectedBlock !== blockId) return null;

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
            onClick={() => void run(() => saveNote(note.text, note.reflection, note.bookmarked))}
          >
            {t("Save private note")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The Notes tab's picker for the Guided rail (`LessonContextRail`), which still
 * uses it. The reading face and the dock write notes per block instead, from
 * the block's own note card, so they never ask the reader to pick one.
 */
export function NotesPanel() {
  const { t } = useTranslation();
  const { blocks, selectedBlock, selectBlock, blockTypeLabel } = useLesson();

  return (
    <div>
      <h2 className="flex items-center gap-2 text-sm font-strong text-foreground">
        <StickyNote size={16} aria-hidden="true" className="text-brand-text" />
        {t("Private notes")}
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("Only you can view your notes and reflections.")}
      </p>
      <label
        htmlFor="lesson-block-picker"
        className="mt-3 block text-xs font-label text-foreground"
      >
        {t("Lesson block")}
      </label>
      <select
        id="lesson-block-picker"
        aria-label={t("Lesson block")}
        value={selectedBlock}
        onChange={event => selectBlock(event.target.value)}
        className="mt-1 w-full rounded-control border border-border bg-card p-2 text-sm text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <option value="">{t("Choose a block")}</option>
        {blocks.map((block, index) => (
          <option key={block.id} value={block.id}>
            {`${index + 1}. ${blockLabel(block, blockTypeLabel)}`}
          </option>
        ))}
      </select>
      <BlockNoteEditor blockId={selectedBlock} />
    </div>
  );
}
