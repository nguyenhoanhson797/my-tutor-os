"use client";

import { useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { useTranslation } from "react-i18next";
import { Button, Popconfirm } from "@/shared/ui/antd";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  GripVertical,
  ListChecks,
  Plus,
  Trash2,
} from "lucide-react";
import type { DraftModuleContent, DraftLessonContent } from "../draft/applyOps";
import { lessonKind, moduleSummary } from "../model";
import { useStudio } from "../StudioContext";
import { draftBlocked } from "../draftStatus";

export interface OutlineItemProps {
  module: DraftModuleContent;
  collapsed: boolean;
  selectedLessonId: string | null;
  onToggle: () => void;
  onSelectLesson: (lessonId: string | null) => void;
  onAddLesson: () => void;
}

export function OutlineItem({
  module,
  collapsed,
  selectedLessonId,
  onToggle,
  onSelectLesson,
  onAddLesson,
}: OutlineItemProps) {
  const { t } = useTranslation();
  const { draft } = useStudio();
  const blocked = draftBlocked(draft.status);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(module.title);
  const [grabbed, setGrabbed] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const { setNodeRef: setModuleRef, attributes: moduleAttributes, listeners: moduleListeners } =
    useSortable({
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

  function moveModule(offset: -1 | 1) {
    const modules = draft.content?.modules ?? [];
    const from = modules.findIndex(item => item.id === module.id);
    const target = from + offset;
    if (from < 0 || target < 0 || target >= modules.length) return;
    draft.dispatch([{ op: "move_module", id: module.id, index: target }]);
    setAnnouncement(
      offset < 0
        ? t("Moved {{title}} up", { title: module.title })
        : t("Moved {{title}} down", { title: module.title }),
    );
  }

  function onHandleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      setGrabbed(value => {
        const next = !value;
        setAnnouncement(
          next
            ? t("Picked up {{title}}. Use the arrow keys to move it, Space to drop.", {
                title: module.title,
              })
            : t("Dropped {{title}}.", { title: module.title }),
        );
        return next;
      });
      return;
    }
    if (!grabbed) return;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveModule(-1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      moveModule(1);
    } else if (event.key === "Escape") {
      setGrabbed(false);
      setAnnouncement(t("Cancelled moving {{title}}.", { title: module.title }));
    }
  }

  return (
    <li ref={setModuleRef} className="rounded-control">
      <div className="group flex items-center gap-1 rounded-control px-1 py-1.5 hover:bg-surface-subtle">
        <button
          type="button"
          {...moduleAttributes}
          {...moduleListeners}
          aria-label={t("Move module {{title}}", { title: module.title })}
          aria-pressed={grabbed}
          onKeyDown={onHandleKeyDown}
          className="cursor-grab rounded-control p-1 text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onToggle}
          aria-label={
            collapsed
              ? t("Expand {{title}}", { title: module.title })
              : t("Collapse {{title}}", { title: module.title })
          }
          aria-expanded={!collapsed}
          className="rounded-control p-1 text-muted-foreground"
        >
          {collapsed ? (
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
        <Folder className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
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
              className="block w-full truncate text-left text-sm font-strong text-foreground"
            >
              {module.title}
            </button>
          )}
          {!editing ? (
            <p className="text-xs leading-snug text-muted-foreground">{summaryText}</p>
          ) : null}
          <span role="status" aria-live="polite" className="sr-only">
            {announcement}
          </span>
        </div>
        <Button
          size="small"
          type="text"
          aria-label={t("Add lesson to {{title}}", { title: module.title })}
          icon={<Plus className="h-4 w-4" aria-hidden="true" />}
          disabled={blocked}
          onClick={onAddLesson}
        />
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
            aria-label={t("Delete module {{title}}", { title: module.title })}
            disabled={blocked}
            icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
          />
        </Popconfirm>
      </div>
      {!collapsed ? (
        <ol className="ml-6 mt-1 space-y-0.5 border-l border-border pl-2">
          {module.lessons.map((lesson, index) => (
            <LessonItem
              key={lesson.id}
              lesson={lesson}
              moduleId={module.id}
              index={index}
              selected={lesson.id === selectedLessonId}
              onSelect={() => onSelectLesson(lesson.id)}
            />
          ))}
        </ol>
      ) : null}
    </li>
  );
}

function LessonItem({
  lesson,
  moduleId,
  index,
  selected,
  onSelect,
}: {
  lesson: DraftLessonContent;
  moduleId: string;
  index: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const { draft } = useStudio();
  const blocked = draftBlocked(draft.status);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(lesson.title);
  const [grabbed, setGrabbed] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const { setNodeRef: setLessonRef, attributes: lessonAttributes, listeners: lessonListeners } =
    useSortable({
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

  function moveLesson(offset: -1 | 1) {
    const modules = draft.content?.modules ?? [];
    const moduleIndex = modules.findIndex(item => item.id === moduleId);
    const current = modules[moduleIndex];
    if (!current) return;
    let targetModuleIndex = moduleIndex;
    let targetIndex = index + offset;
    if (targetIndex < 0) {
      targetModuleIndex = moduleIndex - 1;
      const previous = modules[targetModuleIndex];
      if (!previous) return;
      targetIndex = previous.lessons.length;
    } else if (targetIndex >= current.lessons.length) {
      targetModuleIndex = moduleIndex + 1;
      const next = modules[targetModuleIndex];
      if (!next) return;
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
    setAnnouncement(
      offset < 0
        ? t("Moved {{title}} up", { title: lesson.title })
        : t("Moved {{title}} down", { title: lesson.title }),
    );
  }

  function onHandleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      setGrabbed(value => {
        const next = !value;
        setAnnouncement(
          next
            ? t("Picked up {{title}}. Use the arrow keys to move it, Space to drop.", {
                title: lesson.title,
              })
            : t("Dropped {{title}}.", { title: lesson.title }),
        );
        return next;
      });
      return;
    }
    if (!grabbed) return;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveLesson(-1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      moveLesson(1);
    } else if (event.key === "Escape") {
      setGrabbed(false);
      setAnnouncement(t("Cancelled moving {{title}}.", { title: lesson.title }));
    }
  }

  return (
    <li ref={setLessonRef}>
      <div
        className={`group flex items-center gap-1 rounded-control px-1 py-1 ${
          selected ? "bg-accent" : "hover:bg-surface-subtle"
        }`}
      >
        <button
          type="button"
          {...lessonAttributes}
          {...lessonListeners}
          aria-label={t("Move lesson {{title}}", { title: lesson.title })}
          aria-pressed={grabbed}
          onKeyDown={onHandleKeyDown}
          className="cursor-grab rounded-control p-0.5 text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
        {assessment ? (
          <span role="img" aria-label={t("Assessment")} className="text-teal">
            <ListChecks className="h-4 w-4" aria-hidden="true" />
          </span>
        ) : (
          <span className="text-xs text-muted-foreground" aria-hidden="true">
            {index + 1}
          </span>
        )}
        <div className="min-w-0 flex-1">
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
              className={`block w-full truncate text-left text-sm ${
                selected ? "font-label text-brand-soft-foreground" : "text-foreground"
              }`}
            >
              {lesson.title}
            </button>
          )}
          {assessment && !editing ? (
            <span className="block text-xs text-muted-foreground">{t("Assessment")}</span>
          ) : null}
          <span role="status" aria-live="polite" className="sr-only">
            {announcement}
          </span>
        </div>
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
            aria-label={t("Delete lesson {{title}}", { title: lesson.title })}
            disabled={blocked}
            icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
          />
        </Popconfirm>
      </div>
    </li>
  );
}
