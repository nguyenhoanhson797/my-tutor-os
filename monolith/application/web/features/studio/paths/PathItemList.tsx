"use client";

import { Fragment, useRef, useState } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Over,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useTranslation } from "react-i18next";
import { Button, Input } from "@/shared/ui/antd";
import { GripVertical, NotebookPen, Trash2 } from "lucide-react";

import { insertIndex } from "../dragIndex";
import type { EditorItem } from "./api";

export interface PathItemListProps {
  items: EditorItem[];
  editable: boolean;
  /** Replaces the whole ordered list; called for both pointer and keyboard moves. */
  onChange: (items: EditorItem[]) => void;
}

function moveAt(items: EditorItem[], from: number, to: number): EditorItem[] {
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (!moved) return items;
  next.splice(to, 0, moved);
  return next;
}

function minutesLabel(minutes: number, t: (key: string, options?: Record<string, unknown>) => string): string {
  return t("{{count}} min", { count: minutes });
}

function lessonCountLabel(count: number, t: (key: string, options?: Record<string, unknown>) => string): string {
  return count === 1 ? t("1 lesson") : t("{{count}} lessons", { count });
}

/**
 * Drop zones are boundaries between items (and after the last one), matching
 * the `insertIndex` discipline the outline and canvas share: zone k inserts
 * before item k, and a downward move loses one slot to the removal.
 */
function DropBoundary({
  index,
  valid,
  lit,
}: {
  index: number;
  valid: boolean;
  lit: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `path-zone-${index}`,
    data: { kind: "path-zone", index },
  });
  const litBoundary = valid && (lit || isOver);
  return (
    <li
      ref={setNodeRef}
      aria-hidden="true"
      className={`my-0.5 h-1.5 rounded-full transition ${
        litBoundary ? "bg-primary" : "bg-transparent"
      }`}
    />
  );
}

interface RowProps {
  item: EditorItem;
  index: number;
  count: number;
  announcement?: string;
  onNote: (releaseId: string, note: string | null) => void;
  onRemove: (releaseId: string) => void;
}

function PathItemRow({ item, index, announcement, onNote, onRemove }: RowProps) {
  const { t } = useTranslation();
  const [noteOpen, setNoteOpen] = useState(false);
  // Kept as separate elements so each count is its own readable unit.
  const lessons = lessonCountLabel(item.course?.lesson_count ?? 0, t);
  const minutes =
    typeof item.course?.duration_minutes === "number"
      ? minutesLabel(item.course.duration_minutes, t)
      : null;

  const noteArea = noteOpen ? (
    <Input.TextArea
      aria-label={t("Note for {{title}}", { title: item.title })}
      value={item.note ?? ""}
      maxLength={500}
      rows={2}
      autoFocus
      onChange={event => onNote(item.release_id, event.target.value)}
      className="mt-2"
    />
  ) : item.note ? (
    <p className="mt-1 rounded-control bg-surface-subtle px-2 py-1 text-sm text-muted-foreground">
      {item.note}
    </p>
  ) : null;

  const controls = (
    <>
      <Button
        size="small"
        type="text"
        aria-label={
          item.note
            ? t("Edit note for {{title}}", { title: item.title })
            : t("Add note for {{title}}", { title: item.title })
        }
        icon={<NotebookPen className="h-4 w-4" aria-hidden="true" />}
        onClick={() => setNoteOpen(open => !open)}
      />
      <Button
        size="small"
        type="text"
        danger
        aria-label={t("Remove {{title}}", { title: item.title })}
        icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
        onClick={() => onRemove(item.release_id)}
      />
    </>
  );

  return (
    <div className="flex items-start gap-2 rounded-control border border-border bg-card px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-xs font-strong text-muted-foreground" aria-hidden="true">
            {index + 1}
          </span>
          <h3 className="truncate text-sm font-strong text-foreground">{item.title}</h3>
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">
            <span>{lessons}</span>
            {minutes !== null ? (
              <>
                <span aria-hidden="true"> · </span>
                <span>{minutes}</span>
              </>
            ) : null}
          </span>
        </div>
        {noteArea}
        <span role="status" aria-live="polite" className="sr-only">
          {announcement}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">{controls}</div>
    </div>
  );
}

function SortablePathItem({
  item,
  index,
  count,
  onMove,
  onNote,
  onRemove,
}: RowProps & { onMove: (from: number, to: number) => void }) {
  const { t } = useTranslation();
  const { setNodeRef, attributes, listeners } = useSortable({
    id: item.release_id,
    data: { kind: "path-item", index },
  });
  const [grabbed, setGrabbed] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  // A drop right after a real move keeps the "Moved …" announcement instead of
  // replacing it with "Dropped …" — the move is the news worth hearing.
  const movedRef = useRef(false);

  function move(offset: -1 | 1) {
    const to = index + offset;
    if (to < 0 || to >= count) return;
    movedRef.current = true;
    onMove(index, to);
    setAnnouncement(
      offset < 0
        ? t("Moved {{title}} up", { title: item.title })
        : t("Moved {{title}} down", { title: item.title }),
    );
  }

  function onHandleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      setGrabbed(value => {
        const next = !value;
        if (next) {
          movedRef.current = false;
          setAnnouncement(
            t("Picked up {{title}}. Use the arrow keys to move it, Space to drop.", {
              title: item.title,
            }),
          );
        } else if (!movedRef.current) {
          setAnnouncement(t("Dropped {{title}}.", { title: item.title }));
        }
        return next;
      });
      return;
    }
    if (!grabbed) return;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "Escape") {
      setGrabbed(false);
      setAnnouncement(t("Cancelled moving {{title}}.", { title: item.title }));
    }
  }

  return (
    <li ref={setNodeRef} className="rounded-control">
      <div className="flex items-start gap-1">
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={t("Move {{title}}", { title: item.title })}
          aria-pressed={grabbed}
          onKeyDown={onHandleKeyDown}
          className="mt-2 cursor-grab rounded-control p-1 text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <PathItemRow
            item={item}
            index={index}
            count={count}
            announcement={announcement}
            onNote={onNote}
            onRemove={onRemove}
          />
        </div>
      </div>
    </li>
  );
}

function StaticPathItem(props: RowProps) {
  return (
    <li className="rounded-control">
      <PathItemRow {...props} />
    </li>
  );
}

export function PathItemList({ items, editable, onChange }: PathItemListProps) {
  const { t } = useTranslation();
  // Keyboard reordering is deterministic per row (Space to grab, arrows to
  // move, Space to drop); pointer dragging runs through dnd-kit with the
  // shared insertIndex mapping deciding the resulting order.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [zone, setZone] = useState<number | null>(null);

  function zoneFromOver(over: Over | null) {
    const data = over?.data.current as { kind?: string; index?: number } | null | undefined;
    if (
      (data?.kind === "path-zone" || data?.kind === "path-item") &&
      typeof data.index === "number"
    ) {
      return data.index;
    }
    return null;
  }

  function handleDragStart(event: DragStartEvent) {
    const index = event.active.data.current?.index;
    if (typeof index === "number") {
      setDragFrom(index);
      setZone(index);
    }
  }

  function handleDragOver(event: DragOverEvent) {
    setZone(zoneFromOver(event.over));
  }

  function settle() {
    setDragFrom(null);
    setZone(null);
  }

  function handleDragEnd(event: DragEndEvent) {
    const from = dragFrom;
    const target = zoneFromOver(event.over);
    settle();
    if (from === null || target === null) return;
    const index = insertIndex(from, target, items.length);
    if (index === null) return;
    onChange(moveAt(items, from, index));
  }

  function moveByKeyboard(from: number, to: number) {
    if (from < 0 || to < 0 || from >= items.length || to >= items.length) return;
    onChange(moveAt(items, from, to));
  }

  function onNote(releaseId: string, note: string | null) {
    onChange(items.map(item => (item.release_id === releaseId ? { ...item, note } : item)));
  }

  function onRemove(releaseId: string) {
    onChange(items.filter(item => item.release_id !== releaseId));
  }

  const indicatorZone =
    dragFrom !== null && zone !== null && insertIndex(dragFrom, zone, items.length) !== null
      ? zone
      : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={settle}
    >
      <SortableContext
        items={items.map(item => item.release_id)}
        strategy={verticalListSortingStrategy}
      >
        <ol className="space-y-1">
          {items.map((item, index) => (
            <Fragment key={item.release_id}>
              {editable ? (
                <DropBoundary
                  index={index}
                  valid={dragFrom !== null && insertIndex(dragFrom, index, items.length) !== null}
                  lit={indicatorZone === index}
                />
              ) : null}
              {editable ? (
                <SortablePathItem
                  item={item}
                  index={index}
                  count={items.length}
                  onMove={moveByKeyboard}
                  onNote={onNote}
                  onRemove={onRemove}
                />
              ) : (
                <StaticPathItem item={item} index={index} count={items.length} onNote={onNote} onRemove={onRemove} />
              )}
            </Fragment>
          ))}
          {editable && items.length > 0 ? (
            <DropBoundary
              index={items.length}
              valid={
                dragFrom !== null && insertIndex(dragFrom, items.length, items.length) !== null
              }
              lit={indicatorZone === items.length}
            />
          ) : null}
        </ol>
      </SortableContext>
      {items.length > 0 && editable ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("Drag the handle or use the keyboard: pick a course up with Space, move it with the arrow keys, drop it with Space.")}
        </p>
      ) : null}
    </DndContext>
  );
}
