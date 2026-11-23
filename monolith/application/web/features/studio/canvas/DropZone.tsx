"use client";

import { useDroppable } from "@dnd-kit/core";

export function DropZone({ lessonId, index }: { lessonId: string; index: number }) {
  const { setNodeRef, isOver } = useDroppable({
    id: `drop-${lessonId}-${index}`,
    data: { kind: "dropzone", lessonId, index },
  });
  return (
    <li
      ref={setNodeRef}
      aria-hidden="true"
      className={`h-2 rounded-full transition ${
        isOver ? "bg-primary/40" : "bg-transparent"
      }`}
    />
  );
}
