"use client";

import dynamic from "next/dynamic";
import type { BlockCanvasProps } from "./canvasCore";

export type { DragNode } from "./dragNodes";
export type { BlockCanvasProps } from "./canvasCore";
export {
  CanvasEmptyState,
  paletteDropOp,
  resolveBlockDrag,
  useCanvasSelection,
  VideoBlockDialog,
} from "./canvasCore";

/**
 * The canvas facade for callers that render the canvas without the builder
 * workspace (the studio specs do). It lazily loads `CanvasDnd.tsx`, which is
 * the only module that mounts `DndContext` and imports dnd-kit. The builder
 * workspace imports `CanvasDnd` directly because it is already inside the
 * builder's deferred chunk (item 474 PR-B): once that chunk lands the canvas
 * paints in the same pass, so the Builder tab has one loading placeholder.
 *
 * The shared outcomes and dialogs live in `canvasCore.tsx` so `CanvasDnd` can
 * import them without pointing back at this module (no module cycle).
 */
const LazyCanvasDnd = dynamic(
  () => import("./CanvasDnd").then(module => module.CanvasDnd),
  { ssr: false },
);

export function BlockCanvas(props: BlockCanvasProps) {
  return <LazyCanvasDnd {...props} />;
}
