import "./setup";
import { describe, expect, it } from "vitest";
import { insertIndex } from "@/features/studio/dragIndex";

/**
 * The drop zones the UI renders are boundaries: zone k sits before item k and
 * zone len sits after the last item. move_* removes before inserting, so a
 * downward drop has to lose one slot. These cases are the contract the canvas
 * and outline share.
 */
describe("insertIndex", () => {
  it("moves an item down one boundary without overshooting", () => {
    // [A,B,C], A to the zone before C -> [B,A,C]
    expect(insertIndex(0, 2, 3)).toBe(1);
  });

  it("appends at the trailing zone", () => {
    // [A,B,C], A to the zone after C -> [B,C,A]
    expect(insertIndex(0, 3, 3)).toBe(2);
  });

  it("moves an item up without shifting", () => {
    // [A,B,C], C to the zone before A -> [C,A,B]
    expect(insertIndex(2, 0, 3)).toBe(0);
    // [A,B,C], C to the zone before B -> [A,C,B]
    expect(insertIndex(2, 1, 3)).toBe(1);
  });

  it("treats the zone on either side of the dragged item as a no-op", () => {
    expect(insertIndex(0, 0, 3)).toBeNull();
    expect(insertIndex(0, 1, 3)).toBeNull();
    expect(insertIndex(1, 1, 3)).toBeNull();
    expect(insertIndex(1, 2, 3)).toBeNull();
  });

  it("has no move for a single item and rejects zones outside the list", () => {
    expect(insertIndex(0, 0, 1)).toBeNull();
    expect(insertIndex(0, 1, 1)).toBeNull();
    expect(insertIndex(0, 2, 1)).toBeNull();
    expect(insertIndex(0, -1, 3)).toBeNull();
    expect(insertIndex(-1, 0, 3)).toBeNull();
  });
});

import type { AuthorBlock } from "@/features/platform/contracts";
import { applyOps, type CourseContent, type DraftOp } from "@/features/studio/draft/applyOps";
import { resolveBlockDrag } from "@/features/studio/canvas/BlockCanvas";
import { resolveOutlineDrag } from "@/features/studio/outline/OutlineTree";
import { findLesson, type OutlineLesson } from "@/features/studio/model";

const m1 = "10000000-0000-4000-8000-000000000001";
const m2 = "10000000-0000-4000-8000-000000000002";
const l1 = "20000000-0000-4000-8000-000000000001";
const l2 = "20000000-0000-4000-8000-000000000002";
const l3 = "20000000-0000-4000-8000-000000000003";
const l4 = "20000000-0000-4000-8000-000000000004";
const a = "30000000-0000-4000-8000-00000000000a";
const b = "30000000-0000-4000-8000-00000000000b";
const c = "30000000-0000-4000-8000-00000000000c";

function textBlock(id: string): AuthorBlock {
  return { id, type: "rich_text", schemaVersion: 1, data: { markdown: id } } as AuthorBlock;
}

function canvasContent(): CourseContent {
  return {
    title: "Canvas",
    modules: [
      {
        id: m1,
        title: "Module 1",
        position: 0,
        lessons: [
          {
            id: l1,
            title: "Lesson 1",
            position: 0,
            blocks: [textBlock(a), textBlock(b), textBlock(c)],
          },
        ],
      },
    ],
  } as unknown as CourseContent;
}

function outlineContent(lessonIds: string[]): CourseContent {
  return {
    title: "Outline",
    modules: [
      {
        id: m1,
        title: "Module 1",
        position: 0,
        lessons: lessonIds.map((id, index) => ({
          id,
          title: id,
          position: index,
          blocks: [],
        })),
      },
      { id: m2, title: "Module 2", position: 1, lessons: [] },
    ],
  } as unknown as CourseContent;
}

function blockOrder(content: CourseContent): string[] {
  return content.modules[0].lessons[0].blocks.map(block => block.id);
}

function lessonOrder(content: CourseContent): string[] {
  return content.modules[0].lessons.map(lesson => lesson.id);
}

function apply(content: CourseContent, ops: DraftOp[]): CourseContent {
  return applyOps(content, ops);
}

function canvasMove(from: number, zone: number): DraftOp[] {
  const content = canvasContent();
  const lesson = findLesson(content, l1) as OutlineLesson;
  return resolveBlockDrag(
    lesson,
    { id: [a, b, c][from], data: { kind: "block", lessonId: l1, index: from } },
    { id: `drop-${l1}-${zone}`, data: { kind: "dropzone", lessonId: l1, index: zone } },
  );
}

describe("canvas reorder against the real applyOps", () => {
  it("drops A in the zone before C", () => {
    expect(blockOrder(apply(canvasContent(), canvasMove(0, 2)))).toEqual([b, a, c]);
  });

  it("appends A at the trailing zone", () => {
    expect(blockOrder(apply(canvasContent(), canvasMove(0, 3)))).toEqual([b, c, a]);
  });

  it("drops C before A", () => {
    expect(blockOrder(apply(canvasContent(), canvasMove(2, 0)))).toEqual([c, a, b]);
  });

  it("drops C before B", () => {
    expect(blockOrder(apply(canvasContent(), canvasMove(2, 1)))).toEqual([a, c, b]);
  });

  it("is a no-op when dropped in place", () => {
    expect(canvasMove(0, 0)).toEqual([]);
    expect(canvasMove(0, 1)).toEqual([]);
    expect(canvasMove(1, 1)).toEqual([]);
  });

  it("is a no-op for a single block, including the trailing zone", () => {
    const content = canvasContent();
    content.modules[0].lessons[0].blocks = [textBlock(a)];
    const lesson = findLesson(content, l1) as OutlineLesson;
    for (const zone of [0, 1, 2]) {
      expect(
        resolveBlockDrag(
          lesson,
          { id: a, data: { kind: "block", lessonId: l1, index: 0 } },
          { id: `drop-${l1}-${zone}`, data: { kind: "dropzone", lessonId: l1, index: zone } },
        ),
      ).toEqual([]);
    }
  });
});

function lessonMove(lessonIds: string[], from: number, zone: number): DraftOp[] {
  const content = outlineContent(lessonIds);
  const moving = lessonIds[from];
  const overId = lessonIds[Math.min(zone, lessonIds.length - 1)] ?? m1;
  return resolveOutlineDrag(
    content,
    { id: moving, data: { kind: "lesson", moduleId: m1, index: from } },
    { id: overId, data: { kind: "lesson", moduleId: m1, index: zone } },
  );
}

describe("outline reorder against the real applyOps", () => {
  it("drops L1 in the zone before L3", () => {
    const ops = lessonMove([l1, l2, l3], 0, 2);
    expect(lessonOrder(apply(outlineContent([l1, l2, l3]), ops))).toEqual([l2, l1, l3]);
  });

  it("drops L1 in the trailing zone", () => {
    const ops = lessonMove([l1, l2, l3], 0, 3);
    expect(lessonOrder(apply(outlineContent([l1, l2, l3]), ops))).toEqual([l2, l3, l1]);
  });

  it("drops L3 before L1", () => {
    const ops = lessonMove([l1, l2, l3], 2, 0);
    expect(lessonOrder(apply(outlineContent([l1, l2, l3]), ops))).toEqual([l3, l1, l2]);
  });

  it("is a no-op when dropped in place", () => {
    expect(lessonMove([l1, l2, l3], 0, 0)).toEqual([]);
    expect(lessonMove([l1, l2, l3], 0, 1)).toEqual([]);
    expect(lessonMove([l1, l2, l3], 1, 2)).toEqual([]);
  });

  it("is a no-op for a single lesson", () => {
    expect(lessonMove([l1], 0, 0)).toEqual([]);
    expect(lessonMove([l1], 0, 1)).toEqual([]);
  });

  it("appends when the lesson is dropped on another module", () => {
    const content = outlineContent([l1, l2]);
    const ops = resolveOutlineDrag(
      content,
      { id: l1, data: { kind: "lesson", moduleId: m1, index: 0 } },
      { id: m2, data: { kind: "module", moduleId: m2 } },
    );
    const result = apply(content, ops);
    expect(result.modules[1].lessons.map(lesson => lesson.id)).toEqual([l1]);
    expect(result.modules[0].lessons.map(lesson => lesson.id)).toEqual([l2]);
  });

  it("inserts before the hovered lesson in another module", () => {
    const content = {
      ...outlineContent([l1, l2]),
      modules: [
        { id: m1, title: "Module 1", position: 0, lessons: [{ id: l4, title: "Only", position: 0, blocks: [] }] },
        { ...outlineContent([l1, l2]).modules[0], id: m2, title: "Module 2", position: 1 },
      ],
    } as unknown as CourseContent;
    const ops = resolveOutlineDrag(
      content,
      { id: l4, data: { kind: "lesson", moduleId: m1, index: 0 } },
      { id: l2, data: { kind: "lesson", moduleId: m2, index: 1 } },
    );
    const result = apply(content, ops);
    expect(result.modules[1].lessons.map(lesson => lesson.id)).toEqual([l1, l4, l2]);
  });
});
