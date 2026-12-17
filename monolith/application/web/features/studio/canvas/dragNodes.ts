/**
 * The shape of a drag node as the canvas reads it (`active.data.current` /
 * `over.data.current`). It lives in its own module, with no dnd-kit import, so
 * the drag outcomes (`paletteDropOp`, `resolveBlockDrag`) can be unit-tested and
 * imported without pulling `@dnd-kit/core` into the caller's graph.
 */
export interface DragNode {
  id: string;
  data?: { kind?: string; lessonId?: string; index?: number } | null;
}
