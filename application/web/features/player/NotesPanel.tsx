"use client";

import { Button, Input } from "@/shared/ui/antd";
import { StickyNote } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useLesson } from "./useLessonSession";

import { InlineAlert } from "@/shared/ui";
/**
 * The learner's private note for one block. Shown in the dock's Notes tab, and
 * in the lesson aside when the dock is not on screen.
 */
export function NotesPanel() {
  const { t } = useTranslation();
  const {
    blocks,
    selectedBlock,
    note,
    noteLoading,
    noteFailed,
    busy,
    run,
    saveNote,
    selectBlock,
    editDraft,
    blockTypeLabel,
  } = useLesson();

  return (
    <div>
      <h2 className="flex items-center gap-2 text-sm font-strong text-foreground">
        <StickyNote size={16} aria-hidden="true" className="text-brand-text" />
        {t("Private notes")}
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("Only you can view your notes and reflections.")}
      </p>
      <label htmlFor="lesson-block-picker" className="mt-3 block text-xs font-label text-foreground">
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
            {`${index + 1}. ${blockTypeLabel(block.type)}`}
          </option>
        ))}
      </select>
      {noteLoading ? (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {t("Loading private note…")}
        </p>
      ) : null}
      {noteFailed ? (
        <InlineAlert appearance="plain" tone="danger" className="mt-2 text-sm text-destructive">
          {t("Your private note could not be loaded.")}
        </InlineAlert>
      ) : null}
      {note ? (
        <div className="mt-3 space-y-2">
          <label htmlFor="lesson-note" className="block text-xs font-label text-foreground">
            {t("Note")}
          </label>
          <Input.TextArea
            id="lesson-note"
            rows={5}
            value={note.text}
            onChange={event =>
              editDraft({
                blockId: selectedBlock,
                note: { ...note, text: event.target.value },
              })
            }
          />
          <label htmlFor="lesson-reflection" className="block text-xs font-label text-foreground">
            {t("Reflection")}
          </label>
          <Input.TextArea
            id="lesson-reflection"
            rows={3}
            value={note.reflection}
            onChange={event =>
              editDraft({
                blockId: selectedBlock,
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
                  blockId: selectedBlock,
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
