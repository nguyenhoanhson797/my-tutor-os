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
import { BookOpen, PanelLeftOpen, PanelRightOpen, Plus } from "lucide-react";
import type { BlockType } from "@/shared/contracts/platform";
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
import { useBuilderLayout } from "../layout/BuilderLayout";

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

/**
 * Side panels. At 1024px and up the left panel is a column that collapses to a
 * thin rail; below that it is a drawer. The right panel is a column from 1440px
 * and an overlay drawer below it, with a rail at 1024px and up while closed.
 * Both panels stay mounted in one place, so the same state drives every width.
 */
const LEFT_PANEL =
  "absolute inset-y-0 left-0 z-30 flex min-h-0 w-block-drawer flex-col border-r border-border bg-card shadow-raised lg:static lg:w-[var(--layout-studio-outline-width)] lg:shadow-none";
const RIGHT_PANEL =
  "absolute inset-y-0 right-0 z-30 flex min-h-0 w-block-drawer flex-col border-l border-border bg-card shadow-raised 2xl:static 2xl:w-[var(--layout-studio-inspector-width)] 2xl:shadow-none";
const RAIL = "hidden w-12 shrink-0 flex-col items-center gap-2 bg-card py-2 lg:flex";
const SCRIM = "absolute inset-0 z-20 bg-overlay";

export function BlockCanvas({ leftRail, rightRail }: BlockCanvasProps) {
  const { t } = useTranslation();
  const { draft, lessonId, blockId, selectBlock, selectedLesson } = useStudio();
  const blocked = draftBlocked(draft.status);
  const { outlineOpen, settingsOpen, focus, toggleOutline, toggleSettings } = useBuilderLayout();
  const [dragging, setDragging] = useState(false);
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
        {leftRail && !focus ? (
          outlineOpen ? (
            <>
              <button
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                className={`${SCRIM} lg:hidden`}
                onClick={toggleOutline}
              />
              <aside id="builder-outline" aria-label={t("Block Library")} className={LEFT_PANEL}>
                {leftRail}
              </aside>
            </>
          ) : (
            <div className={`${RAIL} border-r border-border`}>
              <Button
                type="text"
                aria-label={t("Show block library")}
                aria-expanded={false}
                icon={<PanelLeftOpen className="h-4 w-4" aria-hidden="true" />}
                onClick={toggleOutline}
              />
            </div>
          )
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col bg-card">
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-2 py-1.5 sm:px-3">
              <div className="min-w-0 flex-1">
                <BlockToolbar />
              </div>
              {(leftRail || rightRail) && !focus ? (
                <div className="flex shrink-0 items-center gap-1 lg:hidden">
                  {leftRail ? (
                    <Button
                      size="small"
                      aria-expanded={outlineOpen}
                      aria-controls={outlineOpen ? "builder-outline" : undefined}
                      icon={<PanelLeftOpen className="h-4 w-4" aria-hidden="true" />}
                      onClick={toggleOutline}
                    >
                      {t("Blocks")}
                    </Button>
                  ) : null}
                  {rightRail ? (
                    <Button
                      size="small"
                      aria-expanded={settingsOpen}
                      aria-controls={settingsOpen ? "builder-inspector" : undefined}
                      icon={<PanelRightOpen className="h-4 w-4" aria-hidden="true" />}
                      onClick={toggleSettings}
                    >
                      {t("Inspector")}
                    </Button>
                  ) : null}
                </div>
              ) : null}
          </div>

          <section
            aria-label={t("Block canvas")}
            className="min-h-0 flex-1 overflow-y-auto"
          >
            <div className="mx-auto w-full px-5 py-6 sm:px-8 sm:py-8">
              <div className="mx-auto w-full max-w-content-feature">
                <LessonHero
                  lesson={lesson}
                  courseDescription={draft.content?.description}
                  lessonTotal={lessonTotal}
                />
              </div>
              <ol className="mx-auto mt-7 w-full space-y-5">
                {blocks.length === 0 ? (
                  <li className="mx-auto w-full max-w-reading rounded-card border border-dashed border-border p-10 text-center">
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
            <div className="mx-auto flex w-full max-w-content-feature items-center justify-between gap-3">
              <span>{t("Lesson body")}</span>
              <span>
                {t(blocks.length === 1 ? "{{count}} block" : "{{count}} blocks", {
                  count: blocks.length,
                })}
              </span>
            </div>
          </footer>
        </div>

        {rightRail && !focus ? (
          settingsOpen ? (
            <>
              <button
                type="button"
                tabIndex={-1}
                aria-hidden="true"
                className={`${SCRIM} 2xl:hidden`}
                onClick={toggleSettings}
              />
              <aside id="builder-inspector" aria-label={t("Inspector")} className={RIGHT_PANEL}>
                {rightRail}
              </aside>
            </>
          ) : (
            <div className={`${RAIL} border-l border-border`}>
              <Button
                type="text"
                aria-label={t("Show inspector")}
                aria-expanded={false}
                icon={<PanelRightOpen className="h-4 w-4" aria-hidden="true" />}
                onClick={toggleSettings}
              />
            </div>
          )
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
