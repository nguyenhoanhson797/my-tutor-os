"use client";

import { useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useTranslation } from "react-i18next";
import { Button, Popconfirm } from "@/shared/ui/antd";
import { ChevronDown, ChevronRight, ListChecks, Trash2 } from "lucide-react";

import { OutlineRow } from "@/shared/ui";

import type { DraftModuleContent, DraftLessonContent } from "../draft/applyOps";
import { lessonKind, moduleSummary } from "../model";
import { useStudio } from "../StudioContext";
import { draftBlocked } from "../draftStatus";

/**
 * The authoring outline's rows: the builder's module and lesson rows on the
 * shared `OutlineRow` anatomy. Everything that makes them editable stays here:
 * the drag source, inline rename, add and delete, the collapse toggle and the
 * draft-blocked rules. The shared row owns only what the learner sees too:
 * spacing, marker column, selected state and focus.
 *
 * The row itself is the drag source, with no handle: a pointer press anywhere
 * but a text field or a link starts the drag, and the row's focusable frame
 * keeps the keyboard path (Space picks the row up, the arrows move it, Space
 * drops it, Escape cancels). Delete is an action that shows on hover or focus
 * and always asks before it removes anything.
 */

export interface OutlineModuleRowProps {
  module: DraftModuleContent;
  collapsed: boolean;
  onToggle: () => void;
}

/** A pointer press starts a row drag; typing and link activation keep theirs. */
function canStartRowDrag(event: React.PointerEvent<HTMLElement>): boolean {
  const target = event.target as HTMLElement | null;
  return !target?.closest("input, textarea, select, a");
}

/**
 * The keyboard half of a row: the focused frame picks the row up, moves it
 * with the arrows and drops or cancels it, announcing each step. It is a hook
 * because the module and the lesson row follow exactly the same rules; only
 * what `move` does differs.
 */
function useRowReorder(title: string, move: (offset: -1 | 1) => boolean) {
  const { t } = useTranslation();
  const [grabbed, setGrabbed] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    // Inner controls keep their own keys (Enter selects a lesson, Space opens
    // the collapse toggle): only the row frame itself reorders.
    if (event.target !== event.currentTarget) return;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      setGrabbed(current => {
        const next = !current;
        setAnnouncement(
          next
            ? t("Picked up {{title}}. Use the arrow keys to move it, Space to drop.", {
                title,
              })
            : t("Dropped {{title}}.", { title }),
        );
        return next;
      });
      return;
    }
    if (!grabbed) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const offset: -1 | 1 = event.key === "ArrowUp" ? -1 : 1;
      if (move(offset)) {
        setAnnouncement(
          offset < 0 ? t("Moved {{title}} up", { title }) : t("Moved {{title}} down", { title }),
        );
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      setGrabbed(false);
      setAnnouncement(t("Cancelled moving {{title}}.", { title }));
    }
  }

  return { grabbed, announcement, onKeyDown };
}

/** The row frame: drag source, keyboard target and the hover/focus group. */
const ROW_FRAME =
  "group rounded-control focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The delete action's wrapper: present but quiet until the row is hovered or focused. */
const HOVER_ACTION =
  "inline-flex opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100";

export function OutlineModuleRow({ module, collapsed, onToggle }: OutlineModuleRowProps) {
  const { t } = useTranslation();
  const { draft } = useStudio();
  const blocked = draftBlocked(draft.status);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(module.title);
  const { transform, transition, isDragging, setNodeRef, listeners } = useSortable({
    id: module.id,
    data: { kind: "module", moduleId: module.id },
  });
  const summary = moduleSummary(module);
  const lessonsText = `${summary.lessons} ${t(summary.lessons === 1 ? "lesson" : "lessons")}`;
  // A zero count adds no information and used to truncate as "0 assess…".
  const summaryText =
    summary.assessments > 0
      ? `${lessonsText} · ${summary.assessments} ${t(
          summary.assessments === 1 ? "assessment" : "assessments",
        )}`
      : lessonsText;

  function commitRename() {
    if (!editing) return;
    setEditing(false);
    const value = title.trim();
    if (!value) {
      setTitle(module.title);
      return;
    }
    if (value !== module.title) {
      draft.dispatch([{ op: "update_module", id: module.id, patch: { title: value } }]);
    }
  }

  function moveModule(offset: -1 | 1): boolean {
    const modules = draft.content?.modules ?? [];
    const from = modules.findIndex(item => item.id === module.id);
    const target = from + offset;
    if (from < 0 || target < 0 || target >= modules.length) return false;
    draft.dispatch([{ op: "move_module", id: module.id, index: target }]);
    return true;
  }

  const reorder = useRowReorder(module.title, moveModule);

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      tabIndex={0}
      role="group"
      aria-label={t("Reorder module {{title}}", { title: module.title })}
      aria-keyshortcuts="Space ArrowUp ArrowDown Escape"
      onPointerDown={event => {
        if (!canStartRowDrag(event)) return;
        listeners?.onPointerDown?.(event);
      }}
      onKeyDown={reorder.onKeyDown}
      className={`${ROW_FRAME}${isDragging ? " opacity-60" : ""}`}
    >
      <OutlineRow
        density="module"
        detail={!editing ? summaryText : undefined}
        leading={
          <button
            type="button"
            onClick={onToggle}
            aria-label={
              collapsed
                ? t("Expand {{title}}", { title: module.title })
                : t("Collapse {{title}}", { title: module.title })
            }
            aria-expanded={!collapsed}
            className="inline-flex min-h-control min-w-control items-center justify-center rounded-control p-1 text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring lg:min-h-0 lg:min-w-0"
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        }
        actions={
          <span className={HOVER_ACTION}>
            <Popconfirm
              title={t("Delete this module?")}
              description={t("Its lessons and blocks are removed too.")}
              okText={t("Delete")}
              cancelText={t("Cancel")}
              onConfirm={() => draft.dispatch([{ op: "remove_module", id: module.id }])}
            >
              <Button
                size="small"
                type="text"
                danger
                className="min-h-control min-w-control lg:min-h-0 lg:min-w-0"
                aria-label={t("Delete module {{title}}", { title: module.title })}
                disabled={blocked}
                icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
              />
            </Popconfirm>
          </span>
        }
      >
        {editing ? (
          <input
            autoFocus
            aria-label={t("Module title")}
            value={title}
            maxLength={1000}
            onChange={event => setTitle(event.target.value)}
            onBlur={commitRename}
            onKeyDown={event => {
              if (event.key === "Enter") commitRename();
              if (event.key === "Escape") {
                setTitle(module.title);
                setEditing(false);
              }
            }}
            className="w-full rounded-control border border-border bg-card px-1.5 py-0.5 text-sm font-strong"
          />
        ) : (
          <button
            type="button"
            aria-keyshortcuts="F2"
            onDoubleClick={() => {
              setTitle(module.title);
              setEditing(true);
            }}
            onKeyDown={event => {
              if (event.key !== "F2") return;
              event.preventDefault();
              setTitle(module.title);
              setEditing(true);
            }}
            className="flex min-h-control w-full items-center text-left text-sm font-strong text-foreground lg:min-h-0"
          >
            <span className="min-w-0 truncate">{module.title}</span>
          </button>
        )}
        <span role="status" aria-live="polite" className="sr-only">
          {reorder.announcement}
        </span>
      </OutlineRow>
    </div>
  );
}

export interface OutlineLessonRowProps {
  lesson: DraftLessonContent;
  moduleId: string;
  index: number;
  selected: boolean;
  onSelect: () => void;
  /** Opens the builder on this lesson. */
  onBuild: () => void;
}

export function OutlineLessonRow({
  lesson,
  moduleId,
  index,
  selected,
  onSelect,
  onBuild,
}: OutlineLessonRowProps) {
  const { t } = useTranslation();
  const { draft } = useStudio();
  const blocked = draftBlocked(draft.status);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(lesson.title);
  const { transform, transition, isDragging, setNodeRef, listeners } = useSortable({
    id: lesson.id,
    data: { kind: "lesson", moduleId, index },
  });
  const assessment = lessonKind(lesson) === "assessment";

  function commitRename() {
    if (!editing) return;
    setEditing(false);
    const value = title.trim();
    if (!value) {
      setTitle(lesson.title);
      return;
    }
    if (value !== lesson.title) {
      draft.dispatch([{ op: "update_lesson", id: lesson.id, patch: { title: value } }]);
    }
  }

  function moveLesson(offset: -1 | 1): boolean {
    const modules = draft.content?.modules ?? [];
    const moduleIndex = modules.findIndex(item => item.id === moduleId);
    const current = modules[moduleIndex];
    if (!current) return false;
    let targetModuleIndex = moduleIndex;
    let targetIndex = index + offset;
    if (targetIndex < 0) {
      targetModuleIndex = moduleIndex - 1;
      const previous = modules[targetModuleIndex];
      if (!previous) return false;
      targetIndex = previous.lessons.length;
    } else if (targetIndex >= current.lessons.length) {
      targetModuleIndex = moduleIndex + 1;
      const next = modules[targetModuleIndex];
      if (!next) return false;
      targetIndex = 0;
    }
    const targetModule = modules[targetModuleIndex];
    draft.dispatch([
      {
        op: "move_lesson",
        id: lesson.id,
        module_id: targetModule.id,
        index: targetIndex,
      },
    ]);
    return true;
  }

  const reorder = useRowReorder(lesson.title, moveLesson);

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      tabIndex={0}
      role="group"
      aria-label={t("Reorder lesson {{title}}", { title: lesson.title })}
      aria-keyshortcuts="Space ArrowUp ArrowDown Escape"
      onPointerDown={event => {
        if (!canStartRowDrag(event)) return;
        listeners?.onPointerDown?.(event);
      }}
      onKeyDown={reorder.onKeyDown}
      className={`${ROW_FRAME}${isDragging ? " opacity-60" : ""}`}
    >
      <OutlineRow
        current={selected}
        ariaCurrent={selected ? "true" : undefined}
        marker={
          assessment ? (
            <span role="img" aria-label={t("Assessment")} className="text-teal">
              <ListChecks className="h-4 w-4" aria-hidden="true" />
            </span>
          ) : (
            <span className="w-4 shrink-0 text-center text-xs text-muted-foreground" aria-hidden="true">
              {index + 1}
            </span>
          )
        }
        detail={assessment && !editing ? t("Assessment") : undefined}
        actions={
          <>
            <Button
              size="small"
              type="text"
              className="min-h-control min-w-control lg:min-h-0 lg:min-w-0"
              aria-label={t("Build lesson {{title}}", { title: lesson.title })}
              onClick={onBuild}
            >
              {t("Build")}
            </Button>
            <span className={HOVER_ACTION}>
              <Popconfirm
                title={t("Delete this lesson?")}
                description={t("Its blocks are removed too.")}
                okText={t("Delete")}
                cancelText={t("Cancel")}
                onConfirm={() => draft.dispatch([{ op: "remove_lesson", id: lesson.id }])}
              >
                <Button
                  size="small"
                  type="text"
                  danger
                  className="min-h-control min-w-control lg:min-h-0 lg:min-w-0"
                  aria-label={t("Delete lesson {{title}}", { title: lesson.title })}
                  disabled={blocked}
                  icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                />
              </Popconfirm>
            </span>
          </>
        }
      >
        {editing ? (
          <input
            autoFocus
            aria-label={t("Lesson title")}
            value={title}
            maxLength={1000}
            onChange={event => setTitle(event.target.value)}
            onBlur={commitRename}
            onKeyDown={event => {
              if (event.key === "Enter") commitRename();
              if (event.key === "Escape") {
                setTitle(lesson.title);
                setEditing(false);
              }
            }}
            className="w-full rounded-control border border-border bg-card px-1.5 py-0.5 text-sm"
          />
        ) : (
          <button
            type="button"
            onClick={onSelect}
            aria-keyshortcuts="F2"
            onDoubleClick={() => {
              setTitle(lesson.title);
              setEditing(true);
            }}
            onKeyDown={event => {
              if (event.key !== "F2") return;
              event.preventDefault();
              setTitle(lesson.title);
              setEditing(true);
            }}
            className="flex min-h-control w-full items-center text-left text-sm lg:min-h-0"
          >
            <span className="min-w-0 truncate">{lesson.title}</span>
          </button>
        )}
        <span role="status" aria-live="polite" className="sr-only">
          {reorder.announcement}
        </span>
      </OutlineRow>
    </div>
  );
}
