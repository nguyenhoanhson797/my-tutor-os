import type { AuthorBlock, DraftLesson, DraftModule } from "@/shared/contracts/platform";
import {
  applyOps,
  type CourseContent,
  type CourseLevel,
  type DraftOp,
  type LessonPatch,
  type MetadataPatch,
} from "./applyOps";

/**
 * Undo/redo works with inverse operations, not a whole-document replace: the
 * server only accepts typed draft ops, so an undo has to be sendable through the
 * same `/ops` endpoint. Applying the returned list to the post-operation content
 * reproduces the pre-operation content exactly (after the same normalisation
 * applyOps performs on the server).
 */
type Record_ = Record<string, unknown>;

interface WorkingLesson extends Record_ {
  id: string;
  position: number;
  blocks: WorkingBlock[];
  title?: string;
  objectives?: string[];
  prerequisites?: string[];
  estimated_minutes?: number;
  difficulty?: CourseLevel;
  topics?: string[];
}

interface WorkingBlock extends Record_ {
  id: string;
}

interface WorkingModule extends Record_ {
  id: string;
  position: number;
  lessons: WorkingLesson[];
  title?: string;
  objectives?: string[];
  prerequisites?: string[];
  estimated_minutes?: number;
  difficulty?: CourseLevel;
}

interface WorkingCourse extends Record_ {
  modules: WorkingModule[];
}

const PATCH_KEYS: ReadonlyArray<keyof MetadataPatch> = [
  "title",
  "objectives",
  "prerequisites",
  "estimated_minutes",
  "difficulty",
];

function inversePatch(item: Record_, patch: LessonPatch): LessonPatch {
  const inverse: LessonPatch = {};
  for (const key of PATCH_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    const value = item[key];
    if (key === "estimated_minutes") {
      inverse.estimated_minutes = typeof value === "number" ? value : null;
    } else if (key === "title") {
      inverse.title = typeof value === "string" ? value : null;
    } else if (key === "difficulty") {
      inverse.difficulty = typeof value === "string" ? (value as CourseLevel) : null;
    } else if (key === "objectives") {
      inverse.objectives = Array.isArray(value) ? (value as string[]) : null;
    } else {
      inverse.prerequisites = Array.isArray(value) ? (value as string[]) : null;
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, "topics")) {
    const value = item.topics;
    inverse.topics = Array.isArray(value) ? (value as string[]) : null;
  }
  return inverse;
}

function findModule(working: WorkingCourse, id: string): { module: WorkingModule; index: number } {
  const index = working.modules.findIndex(item => item.id === id);
  if (index < 0) throw new Error(`Cannot invert operation: module ${id} is missing`);
  return { module: working.modules[index], index };
}

function findLesson(
  working: WorkingCourse,
  id: string,
): { module: WorkingModule; moduleId: string; lesson: WorkingLesson; index: number } {
  for (const mod of working.modules) {
    const index = mod.lessons.findIndex(item => item.id === id);
    if (index >= 0) {
      return { module: mod, moduleId: mod.id, lesson: mod.lessons[index], index };
    }
  }
  throw new Error(`Cannot invert operation: lesson ${id} is missing`);
}

function findBlock(
  working: WorkingCourse,
  id: string,
): { lesson: WorkingLesson; lessonId: string; block: WorkingBlock; index: number } {
  for (const mod of working.modules) {
    for (const lesson of mod.lessons) {
      const index = lesson.blocks.findIndex(item => item.id === id);
      if (index >= 0) {
        return { lesson, lessonId: lesson.id, block: lesson.blocks[index], index };
      }
    }
  }
  throw new Error(`Cannot invert operation: block ${id} is missing`);
}

function inverseOf(working: WorkingCourse, op: DraftOp): DraftOp {
  switch (op.op) {
    case "add_module":
      return { op: "remove_module", id: op.module.id };
    case "update_module": {
      const { module: targetModule } = findModule(working, op.id);
      return { op: "update_module", id: op.id, patch: inversePatch(targetModule, op.patch) };
    }
    case "move_module": {
      const { index } = findModule(working, op.id);
      return { op: "move_module", id: op.id, index };
    }
    case "remove_module": {
      const { module: removedModule, index } = findModule(working, op.id);
      return { op: "add_module", module: structuredClone(removedModule) as unknown as DraftModule, index };
    }
    case "add_lesson":
      return { op: "remove_lesson", id: op.lesson.id };
    case "update_lesson": {
      const { lesson } = findLesson(working, op.id);
      return { op: "update_lesson", id: op.id, patch: inversePatch(lesson, op.patch) };
    }
    case "move_lesson": {
      const { moduleId, index } = findLesson(working, op.id);
      return { op: "move_lesson", id: op.id, module_id: moduleId, index };
    }
    case "remove_lesson": {
      const { moduleId, lesson, index } = findLesson(working, op.id);
      return {
        op: "add_lesson",
        module_id: moduleId,
        lesson: structuredClone(lesson) as unknown as DraftLesson,
        index,
      };
    }
    case "add_block":
      return { op: "remove_block", id: op.block.id };
    case "update_block": {
      const { block } = findBlock(working, op.id);
      return {
        op: "update_block",
        // The forward op may rename the block; locate it by the new id.
        id: op.block.id,
        block: structuredClone(block) as unknown as AuthorBlock,
      };
    }
    case "move_block": {
      const { lessonId, index } = findBlock(working, op.id);
      return { op: "move_block", id: op.id, lesson_id: lessonId, index };
    }
    case "remove_block": {
      const { lessonId, block, index } = findBlock(working, op.id);
      return {
        op: "add_block",
        lesson_id: lessonId,
        block: structuredClone(block) as unknown as AuthorBlock,
        index,
      };
    }
  }
}

/**
 * Returns the inverse operations for a successfully applied batch, in the order
 * they must be sent to undo the whole batch.
 */
export function invertOps(before: CourseContent, ops: ReadonlyArray<DraftOp>): DraftOp[] {
  // The typing path: one update_block. The generic loop clones the whole course
  // and re-applies the op through applyOps just to read one previous block;
  // reading it directly is the same inverse and keeps a keystroke cheap.
  if (ops.length === 1 && ops[0].op === "update_block") {
    const { block } = findBlock(
      before as unknown as WorkingCourse,
      ops[0].id,
    );
    return [
      {
        op: "update_block",
        id: ops[0].block.id,
        block: structuredClone(block) as unknown as AuthorBlock,
      },
    ];
  }
  let working = structuredClone(before) as unknown as WorkingCourse;
  const inverses: DraftOp[] = [];
  for (const op of ops) {
    inverses.push(inverseOf(working, op));
    working = applyOps(working as unknown as CourseContent, [op]) as unknown as WorkingCourse;
  }
  return inverses.reverse();
}
