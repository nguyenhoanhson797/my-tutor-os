"use client";

import { useMemo, useState } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/antd";
import { OutlineList } from "@/shared/ui";
import { Plus } from "lucide-react";
import type { DraftOp } from "../draft/applyOps";
import { useStudio } from "../StudioContext";
import { createLesson, createModule } from "../model";
import { draftBlocked } from "../draftStatus";
import { crossListIndex, insertIndex } from "../dragIndex";
import type { CourseContent } from "../draft/applyOps";
import type { DraftLessonContent, DraftModuleContent } from "../draft/applyOps";
import { OutlineLessonRow, OutlineModuleRow } from "./OutlineRows";

interface DragNode {
  id: string;
  data?: { kind?: string; moduleId?: string; index?: number } | null;
}

/**
 * Maps a dnd-kit drag result onto typed outline ops. Exported so drag outcomes
 * can be checked without synthesising pointer geometry.
 */
export function resolveOutlineDrag(
  content: CourseContent,
  active: DragNode,
  over: DragNode,
): DraftOp[] {
  const activeData = active.data;
  const overData = over.data;
  if (!activeData?.kind || !overData?.kind || active.id === over.id) return [];

  if (activeData.kind === "module") {
    const zone = content.modules.findIndex(
      module => module.id === (overData.kind === "module" ? over.id : overData.moduleId),
    );
    const from = content.modules.findIndex(module => module.id === active.id);
    if (from < 0) return [];
    const index = insertIndex(from, zone, content.modules.length);
    if (index === null) return [];
    return [{ op: "move_module", id: active.id, index }];
  }

  if (activeData.kind !== "lesson") return [];
  const targetModuleId = overData.moduleId;
  const targetModule = content.modules.find(module => module.id === targetModuleId);
  if (!targetModule) return [];
  const zone =
    overData.kind === "lesson"
      ? overData.index ?? targetModule.lessons.length
      : targetModule.lessons.length;
  const index =
    activeData.moduleId === targetModuleId
      ? insertIndex(activeData.index ?? 0, zone, targetModule.lessons.length)
      : crossListIndex(zone, targetModule.lessons.length);
  if (index === null) return [];
  return [
    {
      op: "move_lesson",
      id: active.id,
      module_id: targetModuleId as string,
      index,
    },
  ];
}

export function OutlineTree() {
  const { t } = useTranslation();
  const { draft, lessonId, selectLesson } = useStudio();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  // Keyboard reordering is handled deterministically by each row: dnd-kit's
  // sortable keyboard coordinates need layout rectangles, which are unreliable
  // for nested module/lesson lists. Pointer dragging still runs through dnd-kit.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );
  const content = draft.content;
  const blocked = draftBlocked(draft.status);

  const ids = useMemo(() => {
    if (!content) return [];
    return content.modules.flatMap(module => [
      module.id,
      ...module.lessons.map(lesson => lesson.id),
    ]);
  }, [content]);

  if (!content) {
    return <p className="text-sm text-muted-foreground">{t("Loading outline…")}</p>;
  }

  function handleDragEnd(event: DragEndEvent) {
    if (!content) return;
    const { active, over } = event;
    if (!over) return;
    const ops = resolveOutlineDrag(
      content,
      { id: String(active.id), data: active.data.current },
      { id: String(over.id), data: over.data.current },
    );
    if (ops.length > 0) draft.dispatch(ops);
  }

  function addModule() {
    const position = content ? content.modules.length : 0;
    draft.dispatch([
      {
        op: "add_module",
        module: createModule(t("Module {{number}}", { number: position + 1 }), position),
        index: position,
      },
    ]);
  }

  function addLesson(moduleId: string) {
    const target = content?.modules.find(module => module.id === moduleId);
    if (!target) return;
    const position = target.lessons.length;
    draft.dispatch([
      {
        op: "add_lesson",
        module_id: moduleId,
        lesson: createLesson(t("New lesson"), position),
        index: position,
      },
    ]);
  }

  function toggle(moduleId: string) {
    setCollapsed(current => {
      const next = new Set(current);
      if (next.has(moduleId)) next.delete(moduleId);
      else next.add(moduleId);
      return next;
    });
  }

  return (
    <section aria-label={t("Course outline")} className="flex h-full flex-col">
      <h2 className="mb-3 text-size-base font-strong text-foreground">
        {t("Course Outline")}
      </h2>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <div className="flex-1 overflow-auto pb-3">
            <OutlineList<DraftLessonContent, DraftModuleContent>
              ariaLabel={t("Course outline")}
              modules={content.modules}
              selectedLessonId={lessonId}
              inset="wide"
              isModuleOpen={module => !collapsed.has(module.id)}
              renderModule={(module, { open }) => (
                <OutlineModuleRow
                  module={module}
                  collapsed={!open}
                  onToggle={() => toggle(module.id)}
                  onAddLesson={() => addLesson(module.id)}
                />
              )}
              renderLesson={(lesson, { module, index, current }) => (
                <OutlineLessonRow
                  lesson={lesson}
                  moduleId={module.id}
                  index={index}
                  selected={current}
                  onSelect={() => selectLesson(lesson.id)}
                />
              )}
            />
          </div>
        </SortableContext>
      </DndContext>
      <Button
        block
        icon={<Plus className="h-4 w-4" aria-hidden="true" />}
        disabled={blocked}
        onClick={addModule}
        className="mt-2 min-h-control lg:min-h-0"
      >
        {t("Add module")}
      </Button>
    </section>
  );
}
