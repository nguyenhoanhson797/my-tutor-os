import {
  CheckError,
  DUPLICATE_ID,
  INVALID_BLOCK,
  INVALID_INDEX,
  INVALID_PAYLOAD,
  NOT_FOUND,
  OpError,
  Reject,
  type CourseContent,
  type DraftOp,
  type JsonRecord,
  type Path,
  type WorkingBlock,
  type WorkingCourse,
  type WorkingLesson,
  type WorkingModule,
} from "./applyOpsTypes";
import type { AuthorBlock } from "@/shared/contracts/platform";
import {
  arrayAt,
  checkKeys,
  expectObject,
  fail,
  intAt,
  isRecord,
  normalizeCourse,
  parseBlock,
  parseLesson,
  parseMetadataPatch,
  parseModule,
  uuidAt,
} from "./applyOpsSchema";

export * from "./applyOpsTypes";

interface ParsedAddModule { op: "add_module"; module: WorkingModule; index: number }
interface ParsedUpdateModule { op: "update_module"; id: string; patch: JsonRecord }
interface ParsedMoveModule { op: "move_module"; id: string; index: number }
interface ParsedRemoveModule { op: "remove_module"; id: string }
interface ParsedAddLesson { op: "add_lesson"; module_id: string; lesson: WorkingLesson; index: number }
interface ParsedUpdateLesson { op: "update_lesson"; id: string; patch: JsonRecord }
interface ParsedMoveLesson { op: "move_lesson"; id: string; module_id: string; index: number }
interface ParsedRemoveLesson { op: "remove_lesson"; id: string }
interface ParsedAddBlock { op: "add_block"; lesson_id: string; block: WorkingBlock; index: number }
interface ParsedUpdateBlock { op: "update_block"; id: string; block: WorkingBlock }
interface ParsedMoveBlock { op: "move_block"; id: string; lesson_id: string; index: number }
interface ParsedRemoveBlock { op: "remove_block"; id: string }

type ParsedOp =
  | ParsedAddModule
  | ParsedUpdateModule
  | ParsedMoveModule
  | ParsedRemoveModule
  | ParsedAddLesson
  | ParsedUpdateLesson
  | ParsedMoveLesson
  | ParsedRemoveLesson
  | ParsedAddBlock
  | ParsedUpdateBlock
  | ParsedMoveBlock
  | ParsedRemoveBlock;

const OP_NAMES = new Set([
  "add_module",
  "update_module",
  "move_module",
  "remove_module",
  "add_lesson",
  "update_lesson",
  "move_lesson",
  "remove_lesson",
  "add_block",
  "update_block",
  "move_block",
  "remove_block",
]);

function isBlockLocation(path: Path, op: string | null): boolean {
  if (op === "add_block" || op === "update_block") {
    return path.length > 1 && path[1] === "block";
  }
  if (op === "add_lesson") {
    return path.length > 2 && path[1] === "lesson" && path.slice(2).includes("blocks");
  }
  if (op === "add_module") {
    if (!(path.length > 3 && path[1] === "module" && path.slice(2).includes("lessons"))) return false;
    const lessonPart = path.indexOf("lessons", 2);
    return lessonPart >= 0 && path.slice(lessonPart + 1).includes("blocks");
  }
  return false;
}

function parseOpUnchecked(raw: unknown): ParsedOp {
  const op = expectObject(raw, []);
  const name = op.op;
  if (typeof name !== "string" || !OP_NAMES.has(name)) fail([]);
  const path: Path = [name];
  switch (name) {
    case "add_module": {
      checkKeys(op, path, ["op", "module", "index"], []);
      return {
        op: name,
        module: parseModule(op.module, [...path, "module"]),
        index: intAt(op.index, [...path, "index"]),
      };
    }
    case "update_module": {
      checkKeys(op, path, ["op", "id", "patch"], []);
      return {
        op: name,
        id: uuidAt(op.id, [...path, "id"]),
        patch: parseMetadataPatch(op.patch, [...path, "patch"]),
      };
    }
    case "move_module": {
      checkKeys(op, path, ["op", "id", "index"], []);
      return {
        op: name,
        id: uuidAt(op.id, [...path, "id"]),
        index: intAt(op.index, [...path, "index"]),
      };
    }
    case "remove_module": {
      checkKeys(op, path, ["op", "id"], []);
      return { op: name, id: uuidAt(op.id, [...path, "id"]) };
    }
    case "add_lesson": {
      checkKeys(op, path, ["op", "module_id", "lesson", "index"], []);
      return {
        op: name,
        module_id: uuidAt(op.module_id, [...path, "module_id"]),
        lesson: parseLesson(op.lesson, [...path, "lesson"]),
        index: intAt(op.index, [...path, "index"]),
      };
    }
    case "update_lesson": {
      checkKeys(op, path, ["op", "id", "patch"], []);
      return {
        op: name,
        id: uuidAt(op.id, [...path, "id"]),
        patch: parseMetadataPatch(op.patch, [...path, "patch"], true),
      };
    }
    case "move_lesson": {
      checkKeys(op, path, ["op", "id", "module_id", "index"], []);
      return {
        op: name,
        id: uuidAt(op.id, [...path, "id"]),
        module_id: uuidAt(op.module_id, [...path, "module_id"]),
        index: intAt(op.index, [...path, "index"]),
      };
    }
    case "remove_lesson": {
      checkKeys(op, path, ["op", "id"], []);
      return { op: name, id: uuidAt(op.id, [...path, "id"]) };
    }
    case "add_block": {
      checkKeys(op, path, ["op", "lesson_id", "block", "index"], []);
      return {
        op: name,
        lesson_id: uuidAt(op.lesson_id, [...path, "lesson_id"]),
        block: parseBlock(op.block, [...path, "block"]),
        index: intAt(op.index, [...path, "index"]),
      };
    }
    case "update_block": {
      checkKeys(op, path, ["op", "id", "block"], []);
      return {
        op: name,
        id: uuidAt(op.id, [...path, "id"]),
        block: parseBlock(op.block, [...path, "block"]),
      };
    }
    case "move_block": {
      checkKeys(op, path, ["op", "id", "lesson_id", "index"], []);
      return {
        op: name,
        id: uuidAt(op.id, [...path, "id"]),
        lesson_id: uuidAt(op.lesson_id, [...path, "lesson_id"]),
        index: intAt(op.index, [...path, "index"]),
      };
    }
    case "remove_block": {
      checkKeys(op, path, ["op", "id"], []);
      return { op: name, id: uuidAt(op.id, [...path, "id"]) };
    }
    default:
      return fail([]);
  }
}

function parseBlockList(raw: unknown, path: Path): void {
  arrayAt(raw, path, { max: 1000 }, (entry, itemPath) => parseBlock(entry, itemPath));
}

/**
 * Pydantic reports field and extra-field errors together, and `_parse` treats
 * the op as invalid_block when any error sits in the block subtree. checkKeys
 * throws on a parent extra before the nested children are parsed, so inspect
 * the nested payload directly to preserve that precedence.
 */
function hasNestedBlockError(raw: unknown, name: string): boolean {
  if (!isRecord(raw)) return false;
  try {
    switch (name) {
      case "add_block":
      case "update_block":
        if (raw.block !== undefined) parseBlock(raw.block, [name, "block"]);
        return false;
      case "add_lesson": {
        const lesson = raw.lesson;
        if (!isRecord(lesson) || lesson.blocks === undefined) return false;
        parseBlockList(lesson.blocks, [name, "lesson", "blocks"]);
        return false;
      }
      case "add_module": {
        const moduleData = raw.module;
        if (!isRecord(moduleData) || moduleData.lessons === undefined) return false;
        // An error at module.lessons itself is not a block location for
        // add_module (Python requires a "blocks" segment after "lessons").
        if (!Array.isArray(moduleData.lessons)) return false;
        moduleData.lessons.forEach((lesson, index) => {
          if (isRecord(lesson) && lesson.blocks !== undefined) {
            parseBlockList(lesson.blocks, [name, "module", "lessons", index, "blocks"]);
          }
        });
        return false;
      }
      default:
        return false;
    }
  } catch (error) {
    return error instanceof CheckError && isBlockLocation(error.path, name);
  }
}

function parseOp(raw: unknown, index: number): ParsedOp {
  try {
    return parseOpUnchecked(raw);
  } catch (error) {
    if (error instanceof CheckError) {
      const name = isRecord(raw) && typeof raw.op === "string" ? raw.op : null;
      const inBlock = name !== null && (hasNestedBlockError(raw, name) || isBlockLocation(error.path, name));
      throw new OpError(index, inBlock ? INVALID_BLOCK : INVALID_PAYLOAD);
    }
    throw error;
  }
}

function cloneContent(content: CourseContent): WorkingCourse {
  return structuredClone(content) as unknown as WorkingCourse;
}

function allIds(working: WorkingCourse): Set<string> {
  const ids = new Set<string>();
  for (const mod of working.modules) {
    ids.add(mod.id);
    for (const lesson of mod.lessons) {
      ids.add(lesson.id);
      for (const block of lesson.blocks) ids.add(block.id);
    }
  }
  return ids;
}

function subtreeIds(item: WorkingModule | WorkingLesson): string[] {
  const ids = [item.id];
  for (const lesson of (item.lessons ?? []) as WorkingLesson[]) {
    ids.push(lesson.id);
    for (const block of lesson.blocks) ids.push(block.id);
  }
  for (const block of (item.blocks ?? []) as WorkingBlock[]) ids.push(block.id);
  return ids;
}

function requireFresh(working: WorkingCourse, newIds: string[]) {
  const existing = allIds(working);
  if (new Set(newIds).size !== newIds.length || newIds.some(id => existing.has(id))) {
    throw new Reject(DUPLICATE_ID);
  }
}

function findModule(working: WorkingCourse, id: string): WorkingModule {
  for (const mod of working.modules) {
    if (mod.id === id) return mod;
  }
  throw new Reject(NOT_FOUND);
}

function findLesson(working: WorkingCourse, id: string): { module: WorkingModule; lesson: WorkingLesson } {
  for (const mod of working.modules) {
    for (const lesson of mod.lessons) {
      if (lesson.id === id) return { module: mod, lesson };
    }
  }
  throw new Reject(NOT_FOUND);
}

function findBlock(
  working: WorkingCourse,
  id: string,
): { lesson: WorkingLesson; position: number; block: WorkingBlock } {
  for (const mod of working.modules) {
    for (const lesson of mod.lessons) {
      const position = lesson.blocks.findIndex(block => block.id === id);
      if (position >= 0) return { lesson, position, block: lesson.blocks[position] };
    }
  }
  throw new Reject(NOT_FOUND);
}

function take<T extends { id: string }>(siblings: T[], id: string): T {
  const position = siblings.findIndex(item => item.id === id);
  if (position < 0) throw new Reject(NOT_FOUND);
  return siblings.splice(position, 1)[0];
}

function place<T>(siblings: T[], index: number, item: T) {
  if (index < 0 || index > siblings.length) throw new Reject(INVALID_INDEX);
  siblings.splice(index, 0, item);
}

function renumber(working: WorkingCourse) {
  working.modules.forEach((mod, modulePosition) => {
    mod.position = modulePosition;
    mod.lessons.forEach((lesson, lessonPosition) => {
      lesson.position = lessonPosition;
    });
  });
}

function applyParsed(working: WorkingCourse, op: ParsedOp) {
  switch (op.op) {
    case "add_module": {
      requireFresh(working, subtreeIds(op.module));
      place(working.modules, op.index, op.module);
      return;
    }
    case "update_module": {
      Object.assign(findModule(working, op.id), op.patch);
      return;
    }
    case "move_module": {
      place(working.modules, op.index, take(working.modules, op.id));
      return;
    }
    case "remove_module": {
      take(working.modules, op.id);
      return;
    }
    case "add_lesson": {
      const targetModule = findModule(working, op.module_id);
      requireFresh(working, subtreeIds(op.lesson));
      place(targetModule.lessons, op.index, op.lesson);
      return;
    }
    case "update_lesson": {
      Object.assign(findLesson(working, op.id).lesson, op.patch);
      return;
    }
    case "move_lesson": {
      const source = findLesson(working, op.id).module;
      const lesson = take(source.lessons, op.id);
      const target = findModule(working, op.module_id);
      place(target.lessons, op.index, lesson);
      return;
    }
    case "remove_lesson": {
      take(findLesson(working, op.id).module.lessons, op.id);
      return;
    }
    case "add_block": {
      const lesson = findLesson(working, op.lesson_id).lesson;
      requireFresh(working, [op.block.id]);
      place(lesson.blocks, op.index, op.block);
      return;
    }
    case "update_block": {
      const { lesson, position } = findBlock(working, op.id);
      if (op.block.id !== op.id) requireFresh(working, [op.block.id]);
      lesson.blocks[position] = op.block;
      return;
    }
    case "move_block": {
      const { lesson, position } = findBlock(working, op.id);
      const [block] = lesson.blocks.splice(position, 1);
      const target = findLesson(working, op.lesson_id).lesson;
      place(target.blocks, op.index, block);
      return;
    }
    case "remove_block": {
      const { lesson, position } = findBlock(working, op.id);
      lesson.blocks.splice(position, 1);
      return;
    }
  }
}

function checkDraft(index: number, working: WorkingCourse) {
  try {
    normalizeCourse(working);
  } catch (error) {
    if (error instanceof CheckError) {
      throw new OpError(index, error.path.includes("blocks") ? INVALID_BLOCK : INVALID_PAYLOAD);
    }
    throw error;
  }
}

/**
 * One `update_block`, shared structurally.
 *
 * Typing in a block dispatches this op on every change. The generic path
 * clones the whole course, re-normalizes it once per op and once more at the
 * end; on a 15-lesson course that is three full parses per keystroke, which is
 * where the builder's typing lag came from. The op has already been parsed and
 * its block validated by `parseOp`, all other blocks in the course came out of
 * `normalizeCourse`, so only the path from the course root to the block needs a
 * new object. Unedited blocks keep their identity, which is also how the
 * canvas tells a sibling it has nothing to repaint.
 */
function applySingleBlockUpdate(content: CourseContent, raw: unknown): CourseContent {
  const op = parseOp(raw, 0);
  if (op.op !== "update_block") throw new Error("Expected update_block");
  const modules = content.modules;
  for (let moduleIndex = 0; moduleIndex < modules.length; moduleIndex += 1) {
    const lessons = modules[moduleIndex].lessons;
    for (let lessonIndex = 0; lessonIndex < lessons.length; lessonIndex += 1) {
      const position = lessons[lessonIndex].blocks.findIndex(block => block.id === op.id);
      if (position < 0) continue;
      if (op.block.id !== op.id) {
        // A re-keyed block must not collide with another block, exactly as
        // requireFresh() decides it in the generic path.
        for (const courseModule of modules) {
          for (const lesson of courseModule.lessons) {
            if (lesson.blocks.some(block => block.id === op.block.id)) {
              throw new OpError(0, DUPLICATE_ID);
            }
          }
        }
      }
      const blocks = lessons[lessonIndex].blocks.slice();
      blocks[position] = op.block as unknown as AuthorBlock;
      const lesson = { ...lessons[lessonIndex], blocks };
      const nextLessons = lessons.slice();
      nextLessons[lessonIndex] = lesson;
      const courseModule = { ...modules[moduleIndex], lessons: nextLessons };
      const nextModules = modules.slice();
      nextModules[moduleIndex] = courseModule;
      return { ...content, modules: nextModules };
    }
  }
  throw new OpError(0, NOT_FOUND);
}

/**
 * `assumeNormalized`: the caller guarantees `content` already came out of
 * `normalizeCourse` (the draft controller's content does). That lets a single
 * `update_block` take the structural-sharing path instead of cloning and
 * re-validating the whole course for one keystroke. Plain callers keep the
 * full path, including the normalization its callers rely on.
 */
export interface ApplyOpsOptions {
  assumeNormalized?: boolean;
}

/**
 * Applies draft operations in order to a copy of content. Stops at the first
 * failing operation and throws OpError(index, code), mirroring courses/ops.py.
 */
export function applyOps(
  content: CourseContent,
  ops: ReadonlyArray<DraftOp>,
  options: ApplyOpsOptions = {},
): CourseContent {
  if (
    options.assumeNormalized &&
    ops.length === 1 &&
    isRecord(ops[0] as unknown) &&
    (ops[0] as { op?: unknown }).op === "update_block"
  ) {
    return applySingleBlockUpdate(content, ops[0]);
  }
  const working = cloneContent(content);
  ops.forEach((raw, index) => {
    const op = parseOp(raw, index);
    try {
      applyParsed(working, op);
    } catch (error) {
      if (error instanceof Reject) throw new OpError(index, error.code);
      throw error;
    }
    renumber(working);
    checkDraft(index, working);
  });
  return normalizeCourse(working);
}

