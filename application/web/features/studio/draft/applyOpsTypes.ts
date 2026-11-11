import { decodeHTML } from "entities";

import type { AuthorBlock, CourseDraft, DraftLesson, DraftModule } from "@/shared/contracts/platform";

export type CourseLevel = "beginner" | "intermediate" | "advanced";
export type CourseVisibility = "private" | "unlisted" | "public";

export interface DraftLessonContent extends DraftLesson {
  difficulty?: CourseLevel | null;
  topics?: string[];
}

export interface DraftModuleContent extends Omit<DraftModule, "lessons"> {
  difficulty?: CourseLevel | null;
  lessons: DraftLessonContent[];
}

/**
 * The structural course content that draft operations edit. It is a CourseDraft
 * without the identity and revision envelope, plus the authoring metadata added
 * with migration 0012.
 */
export type CourseContent = Omit<
  CourseDraft,
  "id" | "tenant_id" | "revision" | "imported" | "modules"
> & {
  cover_asset_id?: string | null;
  topic?: string;
  level?: CourseLevel;
  language?: string;
  visibility?: CourseVisibility;
  modules: DraftModuleContent[];
};

export type OpErrorCode =
  | "not_found"
  | "duplicate_id"
  | "invalid_block"
  | "invalid_index"
  | "invalid_payload";

export type MetadataPatch = {
  title?: string | null;
  objectives?: string[] | null;
  prerequisites?: string[] | null;
  estimated_minutes?: number | null;
  difficulty?: CourseLevel | null;
};

export type LessonPatch = MetadataPatch & {
  topics?: string[] | null;
};

export type AddModuleOp = { op: "add_module"; module: DraftModuleContent; index: number };
export type UpdateModuleOp = { op: "update_module"; id: string; patch: MetadataPatch };
export type MoveModuleOp = { op: "move_module"; id: string; index: number };
export type RemoveModuleOp = { op: "remove_module"; id: string };
export type AddLessonOp = { op: "add_lesson"; module_id: string; lesson: DraftLessonContent; index: number };
export type UpdateLessonOp = { op: "update_lesson"; id: string; patch: LessonPatch };
export type MoveLessonOp = { op: "move_lesson"; id: string; module_id: string; index: number };
export type RemoveLessonOp = { op: "remove_lesson"; id: string };
export type AddBlockOp = { op: "add_block"; lesson_id: string; block: AuthorBlock; index: number };
export type UpdateBlockOp = { op: "update_block"; id: string; block: AuthorBlock };
export type MoveBlockOp = { op: "move_block"; id: string; lesson_id: string; index: number };
export type RemoveBlockOp = { op: "remove_block"; id: string };

export type DraftOp =
  | AddModuleOp
  | UpdateModuleOp
  | MoveModuleOp
  | RemoveModuleOp
  | AddLessonOp
  | UpdateLessonOp
  | MoveLessonOp
  | RemoveLessonOp
  | AddBlockOp
  | UpdateBlockOp
  | MoveBlockOp
  | RemoveBlockOp;

/** Mirrors courses/ops.py OpError: the failing operation index and its code. */
export class OpError extends Error {
  constructor(
    readonly index: number,
    readonly code: OpErrorCode,
  ) {
    super(`Draft operation ${index} failed: ${code}`);
    this.name = "OpError";
  }
}

export const NOT_FOUND = "not_found" as const;
export const DUPLICATE_ID = "duplicate_id" as const;
export const INVALID_BLOCK = "invalid_block" as const;
export const INVALID_INDEX = "invalid_index" as const;
export const INVALID_PAYLOAD = "invalid_payload" as const;

export type Path = ReadonlyArray<string | number>;
export type JsonRecord = Record<string, unknown>;

export interface WorkingBlock extends JsonRecord {
  id: string;
  type: string;
  schemaVersion: number;
  data: JsonRecord;
  visibility?: string;
}

export interface WorkingLesson extends JsonRecord {
  id: string;
  position: number;
  blocks: WorkingBlock[];
}

export interface WorkingModule extends JsonRecord {
  id: string;
  position: number;
  lessons: WorkingLesson[];
}

export interface WorkingCourse extends JsonRecord {
  title: string;
  modules: WorkingModule[];
}

export class CheckError extends Error {
  constructor(readonly path: Path) {
    super("Invalid draft payload");
    this.name = "CheckError";
  }
}

export class Reject extends Error {
  constructor(readonly code: typeof NOT_FOUND | typeof DUPLICATE_ID | typeof INVALID_INDEX) {
    super(code);
    this.name = "Reject";
  }
}
