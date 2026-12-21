"use client";

import type { ReactNode } from "react";

import { BlockView } from "@/shared/blocks/BlockView";
import type { AssetView, LearnerBlock } from "@/shared/contracts/platform";
import { cn } from "@/shared/ui";

import { lessonBlockWidthClass } from "./lessonBlockWidth";

/**
 * The lesson beam: one measure and one padding for the reading column, used by
 * the learner route and the builder's Preview so both measure the same.
 */
export const LESSON_BEAM = "mx-auto w-full max-w-content-feature px-4 py-6 sm:px-6 lg:py-8";

/** The lesson sheet: blocks share one card, one gap and one padding. */
export const LESSON_SHEET = "mt-6 space-y-6 rounded-card border border-border bg-card p-panel";

export function LessonBeam({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={cn(LESSON_BEAM, className)}>{children}</div>;
}

export function LessonSheet({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={cn(LESSON_SHEET, className)}>{children}</div>;
}

/**
 * One block's box inside the sheet: the same id, scroll margin, centring and
 * reading/media measure as the learner route, so a block cannot be wider in
 * the preview than in the lesson.
 */
export function LessonBlockBox({
  block,
  className,
  children,
}: {
  block: LearnerBlock;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      id={`block-${block.id}`}
      className={cn(
        "relative mx-auto w-full scroll-mt-6",
        lessonBlockWidthClass(block.type),
        className,
      )}
    >
      {children}
    </div>
  );
}

/** The read-only preview of a lesson's blocks, in the learner's block boxes. */
export function LessonPreviewBlocks({
  blocks,
  assets,
}: {
  blocks: LearnerBlock[];
  assets: Record<string, AssetView>;
}) {
  return (
    <>
      {blocks.map(block => (
        <LessonBlockBox key={block.id} block={block}>
          <BlockView block={block} mode="preview" assetRefs={assets} />
        </LessonBlockBox>
      ))}
    </>
  );
}
