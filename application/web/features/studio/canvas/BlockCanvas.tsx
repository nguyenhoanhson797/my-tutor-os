"use client";

import { Fragment, useState } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { useTranslation } from "react-i18next";
import { Button, Input, Modal } from "@/shared/ui/antd";
import { EmptyState } from "@/shared/ui";
import { BookOpen, ListTree, Plus, Settings2, X } from "lucide-react";
import type { BlockType } from "@/features/platform/contracts";
import type { DraftOp } from "../draft/applyOps";
import {
  createBlock,
  createLesson,
  createModule,
  createVideoBlock,
  type OutlineLesson,
} from "../model";
import { useStudio } from "../StudioContext";
import { draftBlocked } from "../draftStatus";
import { moveBlockOp } from "../dragIndex";
import { CanvasBlock } from "./CanvasBlock";
import { DropZone } from "./DropZone";
import { LessonHero } from "../builder/LessonHero";
import { BlockToolbar } from "../toolbar/BlockToolbar";

interface DragNode {
  id: string;
  data?: { kind?: string; lessonId?: string; index?: number } | null;
}

/** Palette drop outcome: inserts the dragged block type at the drop index. */
export function paletteDropOp(
  type: BlockType,
  lessonId: string,
  over: DragNode,
): DraftOp[] {
  if (type === "video") return [];
  const overData = over.data;
  if (!overData || (overData.kind !== "block" && overData.kind !== "dropzone")) return [];
  if (overData.lessonId !== lessonId) return [];
  return [
    {
      op: "add_block",
      lesson_id: lessonId,
      block: createBlock(type),
      index: overData.index ?? 0,
    },
  ];
}

/** Block reorder outcome, shared by the canvas and its tests. */
export function resolveBlockDrag(
  lesson: OutlineLesson,
  active: DragNode,
  over: DragNode,
): DraftOp[] {
  const activeData = active.data;
  const overData = over.data;
  if (activeData?.kind !== "block") return [];
  if (!overData || (overData.kind !== "block" && overData.kind !== "dropzone")) return [];
  if (overData.lessonId !== lesson.lesson.id && overData.lessonId !== undefined) return [];
  return moveBlockOp(lesson.lesson, active.id, overData.index ?? 0);
}

export interface BlockCanvasProps {
  /** Left rail rendered inside the same drag context (block library / outline). */
  leftRail?: React.ReactNode;
  /** Right rail rendered inside the same drag context (inspector). */
  rightRail?: React.ReactNode;
}

type MobileRail = "left" | "right" | null;

export function BlockCanvas({ leftRail, rightRail }: BlockCanvasProps) {
  const { t } = useTranslation();
  const { draft, lessonId, blockId, selectBlock, selectedLesson } = useStudio();
  const blocked = draftBlocked(draft.status);
  const [dragging, setDragging] = useState(false);
  const [mobileRail, setMobileRail] = useState<MobileRail>(null);
  const [videoAt, setVideoAt] = useState<number | null>(null);
  const [videoUrl, setVideoUrl] = useState("");
  const [videoTitle, setVideoTitle] = useState("");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );
  const lesson = selectedLesson;

  if (!lesson || !lessonId) {
    if (draft.content && draft.content.modules.length === 0) {
      return (
        <div className="flex h-full items-center justify-center rounded-card border border-dashed border-border">
          <EmptyState
            title={t("Start your outline")}
            description={t("Add a module, then add lessons to it.")}
            action={
              <Button
                type="primary"
                disabled={blocked}
                icon={<Plus className="h-4 w-4" aria-hidden="true" />}
                onClick={() =>
                  draft.dispatch([
                    {
                      op: "add_module",
                      module: createModule(t("Module {{number}}", { number: 1 }), 0),
                      index: 0,
                    },
                  ])
                }
              >
                {t("Add module")}
              </Button>
            }
          />
        </div>
      );
    }
    const emptyModule = draft.content?.modules.find(module => module.lessons.length === 0);
    if (emptyModule) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 rounded-card border border-dashed border-border p-10 text-center">
          <p className="text-sm text-muted-foreground">
            {t("This module has no lessons yet.")}
          </p>
          <Button
            type="primary"
            disabled={blocked}
            icon={<Plus className="h-4 w-4" aria-hidden="true" />}
            onClick={() =>
              draft.dispatch([
                {
                  op: "add_lesson",
                  module_id: emptyModule.id,
                  lesson: createLesson(t("New lesson"), 0),
                  index: 0,
                },
              ])
            }
          >
            {t("Add lesson")}
          </Button>
        </div>
      );
    }
    return (
      <div className="flex h-full items-center justify-center rounded-card border border-dashed border-border p-10 text-sm text-muted-foreground">
        {t("Pick a lesson above to edit its blocks.")}
      </div>
    );
  }

  const blocks = lesson.lesson.blocks;
  const lessonTotal =
    draft.content?.modules.reduce((total, module) => total + module.lessons.length, 0) ?? 0;

  function addBlockAt(type: BlockType, index: number) {
    if (!lessonId || blocked) return;
    if (type === "video") {
      setVideoAt(index);
      setVideoUrl("");
      setVideoTitle("");
      return;
    }
    draft.dispatch([
      {
        op: "add_block",
        lesson_id: lessonId,
        block: createBlock(type),
        index,
      },
    ]);
  }

  function handleDragEnd(event: DragEndEvent) {
    setDragging(false);
    if (!lesson || blocked) return;
    const { active, over } = event;
    if (!over) return;
    const activeData = active.data.current as
      | { kind?: string; blockType?: BlockType }
      | undefined;
    const overData = over.data.current as
      | { kind?: string; lessonId?: string; index?: number }
      | undefined;
    if (activeData?.kind === "palette" && activeData.blockType && overData) {
      if (overData.lessonId !== lessonId) return;
      addBlockAt(activeData.blockType, overData.index ?? blocks.length);
      return;
    }
    const ops = resolveBlockDrag(
      lesson,
      { id: String(active.id), data: active.data.current },
      { id: String(over.id), data: over.data.current },
    );
    if (ops.length > 0) draft.dispatch(ops);
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={() => setDragging(true)}
      onDragCancel={() => setDragging(false)}
      onDragEnd={handleDragEnd}
    >
      <div className="relative flex min-h-0 flex-1">
        {leftRail ? (
          <aside
            aria-label={t("Block Library")}
            className="hidden w-[var(--layout-studio-outline-width)] shrink-0 border-r border-border bg-card xl:flex xl:flex-col"
          >
            {leftRail}
          </aside>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col bg-card">
          <div className="shrink-0 border-b border-border px-3 py-1.5">
            <div className="mx-auto w-full max-w-[var(--layout-studio-canvas-width)]">
              <BlockToolbar />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2 xl:hidden">
            {leftRail ? (
              <Button
                size="small"
                icon={<ListTree className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setMobileRail("left")}
              >
                {t("Blocks")}
              </Button>
            ) : null}
            {rightRail ? (
              <Button
                size="small"
                icon={<Settings2 className="h-4 w-4" aria-hidden="true" />}
                onClick={() => setMobileRail("right")}
              >
                {t("Inspector")}
              </Button>
            ) : null}
          </div>

          <section
            aria-label={t("Block canvas")}
            className="min-h-0 flex-1 overflow-y-auto"
          >
            <div className="mx-auto w-full max-w-[var(--layout-studio-canvas-width)] px-5 py-6 sm:px-6 sm:py-8">
              <LessonHero
                lesson={lesson}
                courseDescription={draft.content?.description}
                lessonTotal={lessonTotal}
              />
              <ol className="mt-7 space-y-5">
                {blocks.length === 0 ? (
                  <li className="rounded-card border border-dashed border-border p-10 text-center">
                    <BookOpen
                      className="mx-auto size-icon-md text-muted-foreground"
                      aria-hidden="true"
                    />
                    <p className="mt-2 text-sm text-muted-foreground">
                      {t("No blocks yet. Add a block from the content palette or drag one onto the canvas.")}
                    </p>
                    <Button
                      className="mt-3"
                      type="primary"
                      disabled={blocked}
                      icon={<Plus className="h-4 w-4" aria-hidden="true" />}
                      onClick={() => addBlockAt("rich_text", 0)}
                    >
                      {t("Add text block")}
                    </Button>
                  </li>
                ) : (
                  blocks.map((block, index) => (
                    <Fragment key={block.id}>
                      {dragging ? <DropZone lessonId={lessonId} index={index} /> : null}
                      <CanvasBlock
                        block={block}
                        lessonId={lessonId}
                        index={index}
                        total={blocks.length}
                        selected={block.id === blockId}
                        onInsertAfter={type => addBlockAt(type, index + 1)}
                      />
                    </Fragment>
                  ))
                )}
                {blocks.length > 0 && dragging ? (
                  <DropZone lessonId={lessonId} index={blocks.length} />
                ) : null}
              </ol>
            </div>
          </section>

          <footer className="shrink-0 border-t border-border px-5 py-2.5 text-xs text-muted-foreground">
            <div className="mx-auto flex w-full max-w-[var(--layout-studio-canvas-width)] items-center justify-between gap-3">
              <span>{t("Lesson body")}</span>
              <span>
                {t(blocks.length === 1 ? "{{count}} block" : "{{count}} blocks", {
                  count: blocks.length,
                })}
              </span>
            </div>
          </footer>
        </div>

        {rightRail ? (
          <aside
            aria-label={t("Inspector")}
            className="hidden w-[var(--layout-studio-inspector-width)] shrink-0 border-l border-border bg-card xl:flex xl:flex-col"
          >
            {rightRail}
          </aside>
        ) : null}

        {mobileRail ? (
          <div className="absolute inset-0 z-30 flex xl:hidden">
            <button
              type="button"
              aria-label={t("Close panel")}
              className="absolute inset-0 bg-overlay"
              onClick={() => setMobileRail(null)}
            />
            <div
              className={`relative z-10 flex h-full w-block-drawer flex-col bg-card shadow-raised ${
                mobileRail === "right" ? "ml-auto border-l" : "border-r"
              } border-border`}
            >
              <div className="flex items-center justify-between border-b border-border px-3 py-2">
                <span className="text-xs font-strong uppercase tracking-wide text-muted-foreground">
                  {mobileRail === "left" ? t("Block Library") : t("Inspector")}
                </span>
                <Button
                  type="text"
                  size="small"
                  aria-label={t("Close panel")}
                  icon={<X className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => setMobileRail(null)}
                />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {mobileRail === "left" ? leftRail : rightRail}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <Modal
        open={videoAt !== null}
        title={t("Add a video block")}
        onCancel={() => setVideoAt(null)}
        okText={t("Add video")}
        okButtonProps={{ disabled: !videoTitle.trim() || !videoUrl.trim() }}
        onOk={() => {
          if (videoAt === null) return;
          draft.dispatch([
            {
              op: "add_block",
              lesson_id: lessonId,
              block: createVideoBlock(videoUrl.trim(), videoTitle.trim()),
              index: videoAt,
            },
          ]);
          setVideoAt(null);
        }}
      >
        <div className="space-y-3">
          <label className="block text-sm">
            <span className="mb-1 block font-label">{t("Video title")}</span>
            <Input value={videoTitle} onChange={event => setVideoTitle(event.target.value)} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-label">{t("Embed URL")}</span>
            <Input
              value={videoUrl}
              onChange={event => setVideoUrl(event.target.value)}
              placeholder={t("https://www.youtube-nocookie.com/embed/…")}
            />
          </label>
        </div>
      </Modal>
    </DndContext>
  );
}

export function useCanvasSelection() {
  const { blockId, selectBlock } = useStudio();
  return { blockId, selectBlock };
}
