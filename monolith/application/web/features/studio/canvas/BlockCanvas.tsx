"use client";

import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Input, Modal } from "@/shared/ui/antd";
import { EmptyState } from "@/shared/ui";
import { Plus } from "lucide-react";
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
import type { DragNode } from "./dragNodes";

export type { DragNode } from "./dragNodes";

export interface BlockCanvasProps {
  /** Left rail rendered inside the same drag context (block library / outline). */
  leftRail?: React.ReactNode;
  /** Right rail rendered inside the same drag context (inspector). */
  rightRail?: React.ReactNode;
}

/**
 * The canvas: the drag context, its two rails and the lesson column. It is the
 * only module in the studio that mounts `DndContext`, which is why it lives in
 * `CanvasDnd.tsx` on its own. This module keeps everything that needs no
 * window — the drag outcomes, the empty states, the video dialog — plus a
 * lazily loaded `BlockCanvas` facade for callers that render the canvas
 * without the builder workspace (the studio specs do).
 *
 * The builder workspace imports `CanvasDnd` directly because it is already
 * inside the builder's deferred chunk (item 474 PR-B): once that chunk lands
 * the canvas paints in the same pass, so the Builder tab has one loading
 * placeholder, not two.
 */
const LazyCanvasDnd = dynamic(
  () => import("./CanvasDnd").then(module => module.CanvasDnd),
  { ssr: false },
);

export function BlockCanvas(props: BlockCanvasProps) {
  return <LazyCanvasDnd {...props} />;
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

export function useCanvasSelection() {
  const { blockId, selectBlock } = useStudio();
  return { blockId, selectBlock };
}

/** The "start your outline" / empty-lesson placeholders, in the builder's own frame. */
export function CanvasEmptyState() {
  const { t } = useTranslation();
  const { draft } = useStudio();
  const blocked = draftBlocked(draft.status);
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
  const emptyModule = draft.content?.modules.find(item => item.lessons.length === 0);
  if (emptyModule) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 rounded-card border border-dashed border-border p-10 text-center">
        <p className="text-sm text-muted-foreground">{t("This module has no lessons yet.")}</p>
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

/** The video block dialog; kept beside the canvas because it writes a block. */
export function VideoBlockDialog({
  at,
  onClose,
}: {
  at: number | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { draft, lessonId } = useStudio();
  const [videoUrl, setVideoUrl] = useState("");
  const [videoTitle, setVideoTitle] = useState("");

  const close = useCallback(() => {
    setVideoUrl("");
    setVideoTitle("");
    onClose();
  }, [onClose]);

  return (
    <Modal
      open={at !== null}
      title={t("Add a video block")}
      onCancel={close}
      okText={t("Add video")}
      okButtonProps={{ disabled: !videoTitle.trim() || !videoUrl.trim() }}
      onOk={() => {
        if (at === null || !lessonId) return;
        draft.dispatch([
          {
            op: "add_block",
            lesson_id: lessonId,
            block: createVideoBlock(videoUrl.trim(), videoTitle.trim()),
            index: at,
          },
        ]);
        close();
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
  );
}
