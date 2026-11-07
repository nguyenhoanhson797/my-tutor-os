import { decodeHTML } from "entities";

import type { AuthorBlock, CourseDraft, DraftLesson, DraftModule } from "../../platform/contracts";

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

const NOT_FOUND = "not_found" as const;
const DUPLICATE_ID = "duplicate_id" as const;
const INVALID_BLOCK = "invalid_block" as const;
const INVALID_INDEX = "invalid_index" as const;
const INVALID_PAYLOAD = "invalid_payload" as const;

type Path = ReadonlyArray<string | number>;
type JsonRecord = Record<string, unknown>;

interface WorkingBlock extends JsonRecord {
  id: string;
  type: string;
  schemaVersion: number;
  data: JsonRecord;
  visibility?: string;
}

interface WorkingLesson extends JsonRecord {
  id: string;
  position: number;
  blocks: WorkingBlock[];
}

interface WorkingModule extends JsonRecord {
  id: string;
  position: number;
  lessons: WorkingLesson[];
}

interface WorkingCourse extends JsonRecord {
  title: string;
  modules: WorkingModule[];
}

class CheckError extends Error {
  constructor(readonly path: Path) {
    super("Invalid draft payload");
    this.name = "CheckError";
  }
}

class Reject extends Error {
  constructor(readonly code: typeof NOT_FOUND | typeof DUPLICATE_ID | typeof INVALID_INDEX) {
    super(code);
    this.name = "Reject";
  }
}

function fail(path: Path): never {
  throw new CheckError(path);
}

function has(record: JsonRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expectObject(value: unknown, path: Path): JsonRecord {
  if (!isRecord(value)) fail(path);
  return value;
}

function checkKeys(record: JsonRecord, path: Path, required: readonly string[], optional: readonly string[]) {
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) fail([...path, key]);
  }
  for (const key of required) {
    if (!has(record, key)) fail([...path, key]);
  }
}

function stringAt(
  value: unknown,
  path: Path,
  options: { min?: number; max?: number; pattern?: RegExp; literal?: readonly string[] } = {},
): string {
  if (typeof value !== "string") fail(path);
  if (options.min !== undefined && value.length < options.min) fail(path);
  if (options.max !== undefined && value.length > options.max) fail(path);
  if (options.pattern && !options.pattern.test(value)) fail(path);
  if (options.literal && !options.literal.includes(value)) fail(path);
  return value;
}

function intAt(
  value: unknown,
  path: Path,
  options: { min?: number; max?: number; literal?: readonly number[] } = {},
): number {
  if (typeof value !== "number" || !Number.isInteger(value)) fail(path);
  if (options.min !== undefined && value < options.min) fail(path);
  if (options.max !== undefined && value > options.max) fail(path);
  if (options.literal && !options.literal.includes(value)) fail(path);
  return value;
}

function boolAt(value: unknown, path: Path): boolean {
  if (typeof value !== "boolean") fail(path);
  return value;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidAt(value: unknown, path: Path): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) fail(path);
  return value.toLowerCase();
}

function arrayAt<T>(
  value: unknown,
  path: Path,
  options: { min?: number; max?: number },
  item: (entry: unknown, path: Path) => T,
): T[] {
  if (!Array.isArray(value)) fail(path);
  if (options.min !== undefined && value.length < options.min) fail(path);
  if (options.max !== undefined && value.length > options.max) fail(path);
  return value.map((entry, index) => item(entry, [...path, index]));
}

function stringListAt(value: unknown, path: Path, max?: number): string[] {
  return arrayAt(value, path, { max }, (entry, itemPath) => stringAt(entry, itemPath));
}

function uuidListAt(value: unknown, path: Path, max?: number): string[] {
  return arrayAt(value, path, { max }, (entry, itemPath) => uuidAt(entry, itemPath));
}

function safeMarkdown(markdown: string, path: Path) {
  // Python uses html.unescape, which resolves the full HTML5 named-entity set
  // (for example &colon;). decodeHTML is the matching complete decoder.
  const decoded = decodeHTML(markdown);
  if (/<\s*\/?\s*[a-z!]|(?:javascript|vbscript|data)\s*:/i.test(decoded)) fail(path);
  if (/\]\(\s*(?:https?:)?\/\//i.test(decoded) && /!\[[^\]]*\]\(/i.test(decoded)) fail(path);
}

const DIAGRAM_UNSAFE =
  /\b(?:click|href|callback|call|classDef|style|linkStyle)\b|%%\s*\{|<|>|javascript:|https?:\/\//i;

function safeDiagram(source: string, path: Path) {
  if (!DIAGRAM_UNSAFE.test(source)) return;
  const cleaned = source.replace(/-->|==>|-.->|<-->|<--/g, "");
  if (DIAGRAM_UNSAFE.test(cleaned)) fail(path);
}

const VIDEO_HOSTS = new Set(["www.youtube.com", "www.youtube-nocookie.com", "player.vimeo.com"]);

function safeVideoUrl(url: string, path: Path) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    fail(path);
  }
  if (
    parsed.protocol !== "https:" ||
    !VIDEO_HOSTS.has(parsed.hostname) ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443") ||
    !/^\/(?:embed\/[a-zA-Z0-9_-]+|video\/[0-9]+)$/.test(parsed.pathname) ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    fail(path);
  }
}

function parseOption(raw: unknown, path: Path): JsonRecord {
  const option = expectObject(raw, path);
  checkKeys(option, path, ["id", "text"], []);
  return {
    id: stringAt(option.id, [...path, "id"], { min: 1, max: 100 }),
    text: stringAt(option.text, [...path, "text"], { min: 1, max: 5000 }),
  };
}

function parseSingleAnswer(raw: unknown, path: Path): JsonRecord {
  const answer = expectObject(raw, path);
  checkKeys(answer, path, ["option_id"], []);
  return { option_id: stringAt(answer.option_id, [...path, "option_id"]) };
}

function parseOptionalString(
  record: JsonRecord,
  key: string,
  path: Path,
  options: { max?: number } = {},
): string | undefined {
  if (!has(record, key) || record[key] === null) return undefined;
  return stringAt(record[key], [...path, key], options);
}

function parseBlockData(type: string, raw: unknown, path: Path): JsonRecord {
  const record = expectObject(raw, path);
  switch (type) {
    case "heading": {
      checkKeys(record, path, ["text", "level"], []);
      const text = stringAt(record.text, [...path, "text"], { min: 1, max: 1000 });
      const level = intAt(record.level, [...path, "level"], { literal: [2, 3, 4] });
      return { text, level };
    }
    case "rich_text": {
      checkKeys(record, path, ["markdown"], []);
      const markdown = stringAt(record.markdown, [...path, "markdown"], { max: 100000 });
      safeMarkdown(markdown, [...path, "markdown"]);
      return { markdown };
    }
    case "callout": {
      checkKeys(record, path, ["markdown", "variant"], ["title"]);
      const markdown = stringAt(record.markdown, [...path, "markdown"], { max: 100000 });
      safeMarkdown(markdown, [...path, "markdown"]);
      const variant = stringAt(record.variant, [...path, "variant"], {
        literal: ["info", "warning", "success", "definition"],
      });
      const title = parseOptionalString(record, "title", path, { max: 1000 });
      return { markdown, variant, ...(title !== undefined ? { title } : {}) };
    }
    case "divider": {
      checkKeys(record, path, [], []);
      return {};
    }
    case "quote": {
      checkKeys(record, path, ["markdown"], ["attribution"]);
      const markdown = stringAt(record.markdown, [...path, "markdown"], { max: 100000 });
      safeMarkdown(markdown, [...path, "markdown"]);
      const attribution = parseOptionalString(record, "attribution", path, { max: 500 });
      return { markdown, ...(attribution !== undefined ? { attribution } : {}) };
    }
    case "image": {
      checkKeys(record, path, ["alt"], ["asset_id", "decorative", "caption"]);
      const assetId = has(record, "asset_id") && record.asset_id !== null
        ? uuidAt(record.asset_id, [...path, "asset_id"])
        : null;
      const alt = stringAt(record.alt, [...path, "alt"], { max: 2000 });
      const decorative = has(record, "decorative") ? boolAt(record.decorative, [...path, "decorative"]) : false;
      const caption = parseOptionalString(record, "caption", path, { max: 2000 });
      if (assetId !== null && !decorative && alt.trim() === "") fail(path);
      return {
        alt,
        decorative,
        ...(assetId !== null ? { asset_id: assetId } : {}),
        ...(caption !== undefined ? { caption } : {}),
      };
    }
    case "file_embed": {
      checkKeys(record, path, ["title"], ["asset_id"]);
      const assetId = has(record, "asset_id") && record.asset_id !== null
        ? uuidAt(record.asset_id, [...path, "asset_id"])
        : null;
      const title = stringAt(record.title, [...path, "title"], { min: 1, max: 1000 });
      return { title, ...(assetId !== null ? { asset_id: assetId } : {}) };
    }
    case "video": {
      checkKeys(record, path, ["title"], ["asset_id", "url", "transcript", "captions_asset_id"]);
      const assetId = has(record, "asset_id") && record.asset_id !== null
        ? uuidAt(record.asset_id, [...path, "asset_id"])
        : null;
      const url = has(record, "url") && record.url !== null
        ? stringAt(record.url, [...path, "url"])
        : null;
      const title = stringAt(record.title, [...path, "title"], { min: 1, max: 1000 });
      const transcript = parseOptionalString(record, "transcript", path);
      const captionsAssetId = has(record, "captions_asset_id") && record.captions_asset_id !== null
        ? uuidAt(record.captions_asset_id, [...path, "captions_asset_id"])
        : null;
      if ((assetId === null) === !url) fail(path);
      if (url) safeVideoUrl(url, [...path, "url"]);
      return {
        title,
        ...(assetId !== null ? { asset_id: assetId } : {}),
        ...(url !== null ? { url } : {}),
        ...(transcript !== undefined ? { transcript } : {}),
        ...(captionsAssetId !== null ? { captions_asset_id: captionsAssetId } : {}),
      };
    }
    case "code": {
      checkKeys(record, path, ["code", "language"], ["caption"]);
      const code = stringAt(record.code, [...path, "code"], { max: 100000 });
      const language = stringAt(record.language, [...path, "language"], {
        min: 1,
        max: 64,
        pattern: /^[a-zA-Z0-9_+#.-]+$/,
      });
      const caption = parseOptionalString(record, "caption", path);
      return { code, language, ...(caption !== undefined ? { caption } : {}) };
    }
    case "diagram": {
      checkKeys(record, path, ["source", "format", "alt"], []);
      const source = stringAt(record.source, [...path, "source"], { max: 20000 });
      safeDiagram(source, [...path, "source"]);
      const format = stringAt(record.format, [...path, "format"], { literal: ["mermaid"] });
      const alt = stringAt(record.alt, [...path, "alt"], { min: 1, max: 2000 });
      return { source, format, alt };
    }
    case "quiz.single_choice": {
      checkKeys(record, path, ["prompt", "options", "answer"], ["explanation"]);
      const prompt = stringAt(record.prompt, [...path, "prompt"], { min: 1, max: 20000 });
      const explanation = parseOptionalString(record, "explanation", path);
      const options = arrayAt(record.options, [...path, "options"], { min: 2, max: 100 }, parseOption);
      const answer = parseSingleAnswer(record.answer, [...path, "answer"]);
      const ids = options.map(option => option.id);
      if (new Set(ids).size !== ids.length || !ids.includes(answer.option_id as string)) fail(path);
      return { prompt, ...(explanation !== undefined ? { explanation } : {}), options, answer };
    }
    case "quiz.multiple_choice": {
      checkKeys(record, path, ["prompt", "options", "answer", "scoring"], ["explanation"]);
      const prompt = stringAt(record.prompt, [...path, "prompt"], { min: 1, max: 20000 });
      const explanation = parseOptionalString(record, "explanation", path);
      const options = arrayAt(record.options, [...path, "options"], { min: 2, max: 100 }, parseOption);
      const answerRecord = expectObject(record.answer, [...path, "answer"]);
      checkKeys(answerRecord, [...path, "answer"], ["option_ids"], []);
      const optionIds = arrayAt(
        answerRecord.option_ids,
        [...path, "answer", "option_ids"],
        { min: 1 },
        (entry, itemPath) => stringAt(entry, itemPath),
      );
      const scoring = stringAt(record.scoring, [...path, "scoring"], { literal: ["all_or_nothing"] });
      const ids = options.map(option => option.id);
      if (
        new Set(ids).size !== ids.length ||
        new Set(optionIds).size !== optionIds.length ||
        !optionIds.every(id => ids.includes(id))
      ) {
        fail(path);
      }
      return {
        prompt,
        ...(explanation !== undefined ? { explanation } : {}),
        options,
        answer: { option_ids: optionIds },
        scoring,
      };
    }
    case "quiz.true_false": {
      checkKeys(record, path, ["prompt", "answer"], ["explanation"]);
      const prompt = stringAt(record.prompt, [...path, "prompt"], { min: 1, max: 20000 });
      const explanation = parseOptionalString(record, "explanation", path);
      const answerRecord = expectObject(record.answer, [...path, "answer"]);
      checkKeys(answerRecord, [...path, "answer"], ["value"], []);
      const value = boolAt(answerRecord.value, [...path, "answer", "value"]);
      return { prompt, ...(explanation !== undefined ? { explanation } : {}), answer: { value } };
    }
    case "quiz.fill_blank": {
      checkKeys(record, path, ["prompt", "answer"], ["explanation"]);
      const prompt = stringAt(record.prompt, [...path, "prompt"], { min: 1, max: 20000 });
      const explanation = parseOptionalString(record, "explanation", path);
      const answerRecord = expectObject(record.answer, [...path, "answer"]);
      checkKeys(answerRecord, [...path, "answer"], ["accepted", "case_sensitive", "trim", "collapse_whitespace"], []);
      const accepted = stringListAt(
        answerRecord.accepted,
        [...path, "answer", "accepted"],
        100,
      );
      if (accepted.length < 1) fail([...path, "answer", "accepted"]);
      const caseSensitive = boolAt(answerRecord.case_sensitive, [...path, "answer", "case_sensitive"]);
      const trim = boolAt(answerRecord.trim, [...path, "answer", "trim"]);
      const collapseWhitespace = boolAt(
        answerRecord.collapse_whitespace,
        [...path, "answer", "collapse_whitespace"],
      );
      return {
        prompt,
        ...(explanation !== undefined ? { explanation } : {}),
        answer: {
          accepted,
          case_sensitive: caseSensitive,
          trim,
          collapse_whitespace: collapseWhitespace,
        },
      };
    }
    case "flashcards": {
      checkKeys(record, path, ["cards"], []);
      const cards = arrayAt(record.cards, [...path, "cards"], { min: 1, max: 1000 }, (entry, itemPath) => {
        const card = expectObject(entry, itemPath);
        checkKeys(card, itemPath, ["id", "front", "back"], []);
        return {
          id: stringAt(card.id, [...itemPath, "id"], { min: 1, max: 100 }),
          front: stringAt(card.front, [...itemPath, "front"], { min: 1, max: 10000 }),
          back: stringAt(card.back, [...itemPath, "back"], { min: 1, max: 10000 }),
        };
      });
      if (new Set(cards.map(card => card.id)).size !== cards.length) fail(path);
      return { cards };
    }
    case "reflection": {
      checkKeys(record, path, ["prompt"], ["placeholder"]);
      const prompt = stringAt(record.prompt, [...path, "prompt"], { min: 1, max: 20000 });
      const placeholder = parseOptionalString(record, "placeholder", path);
      return { prompt, ...(placeholder !== undefined ? { placeholder } : {}) };
    }
    default:
      return fail(path);
  }
}

function parsePresentation(raw: unknown, path: Path): JsonRecord {
  const record = expectObject(raw, path);
  checkKeys(record, path, [], ["tone"]);
  const out: JsonRecord = {};
  if (has(record, "tone") && record.tone !== null) {
    out.tone = stringAt(record.tone, [...path, "tone"], { literal: ["neutral", "muted", "accent"] });
  }
  return out;
}

function parseCompletionPolicy(raw: unknown, path: Path): JsonRecord {
  const record = expectObject(raw, path);
  checkKeys(record, path, ["mode", "required"], []);
  return {
    mode: stringAt(record.mode, [...path, "mode"], { literal: ["view", "answer", "manual"] }),
    required: boolAt(record.required, [...path, "required"]),
  };
}

function parseSourceRef(raw: unknown, path: Path): JsonRecord {
  const record = expectObject(raw, path);
  checkKeys(record, path, ["source_id"], ["anchor"]);
  const sourceId = stringAt(record.source_id, [...path, "source_id"], { min: 1, max: 1000 });
  const anchor = parseOptionalString(record, "anchor", path);
  return { source_id: sourceId, ...(anchor !== undefined ? { anchor } : {}) };
}

function parseBlock(raw: unknown, path: Path): WorkingBlock {
  const block = expectObject(raw, path);
  checkKeys(
    block,
    path,
    ["id", "type", "schemaVersion", "data"],
    ["presentation", "completionPolicy", "sourceRefs", "visibility"],
  );
  const id = uuidAt(block.id, [...path, "id"]);
  const type = stringAt(block.type, [...path, "type"]);
  const schemaVersion = intAt(block.schemaVersion, [...path, "schemaVersion"], { literal: [1] });
  const data = parseBlockData(type, block.data, [...path, "data"]);
  // Pydantic accepts explicit null for these optional envelope fields and
  // model_dump(exclude_none=True) drops them again.
  const presentation = has(block, "presentation") && block.presentation !== null
    ? parsePresentation(block.presentation, [...path, "presentation"])
    : undefined;
  const completionPolicy = has(block, "completionPolicy") && block.completionPolicy !== null
    ? parseCompletionPolicy(block.completionPolicy, [...path, "completionPolicy"])
    : undefined;
  if (completionPolicy && completionPolicy.mode === "answer" && !type.startsWith("quiz.")) {
    fail([...path, "completionPolicy"]);
  }
  const sourceRefs = has(block, "sourceRefs") && block.sourceRefs !== null
    ? arrayAt(block.sourceRefs, [...path, "sourceRefs"], {}, parseSourceRef)
    : undefined;
  const visibility = has(block, "visibility")
    ? stringAt(block.visibility, [...path, "visibility"], { literal: ["learner", "instructor"] })
    : "learner";
  const out: JsonRecord = { id, type, schemaVersion, data, visibility };
  if (presentation !== undefined) out.presentation = presentation;
  if (completionPolicy !== undefined) out.completionPolicy = completionPolicy;
  if (sourceRefs !== undefined) out.sourceRefs = sourceRefs;
  return out as WorkingBlock;
}

const LEVELS = ["beginner", "intermediate", "advanced"] as const;
const VISIBILITIES = ["private", "unlisted", "public"] as const;

function parseMetadataFields(record: JsonRecord, path: Path): JsonRecord {
  const objectives = has(record, "objectives") ? stringListAt(record.objectives, [...path, "objectives"], 100) : [];
  const prerequisites = has(record, "prerequisites")
    ? uuidListAt(record.prerequisites, [...path, "prerequisites"], 100)
    : [];
  const estimatedMinutes = has(record, "estimated_minutes") && record.estimated_minutes !== null
    ? intAt(record.estimated_minutes, [...path, "estimated_minutes"], { min: 1, max: 100000 })
    : undefined;
  const difficulty = has(record, "difficulty") && record.difficulty !== null
    ? stringAt(record.difficulty, [...path, "difficulty"], { literal: LEVELS })
    : undefined;
  return {
    objectives,
    prerequisites,
    ...(estimatedMinutes !== undefined ? { estimated_minutes: estimatedMinutes } : {}),
    ...(difficulty !== undefined ? { difficulty } : {}),
  };
}

function parseLesson(raw: unknown, path: Path): WorkingLesson {
  const lesson = expectObject(raw, path);
  checkKeys(lesson, path, ["id", "title", "position"], [
    "blocks",
    "objectives",
    "prerequisites",
    "estimated_minutes",
    "difficulty",
    "topics",
  ]);
  const metadata = parseMetadataFields(lesson, path);
  const id = uuidAt(lesson.id, [...path, "id"]);
  const title = stringAt(lesson.title, [...path, "title"], { min: 1, max: 1000 });
  const position = intAt(lesson.position, [...path, "position"], { min: 0 });
  const topics = has(lesson, "topics")
    ? arrayAt(lesson.topics, [...path, "topics"], { max: 5 }, (entry, itemPath) =>
        stringAt(entry, itemPath, { max: 40 }),
      )
    : [];
  const blocks = has(lesson, "blocks")
    ? arrayAt(lesson.blocks, [...path, "blocks"], { max: 1000 }, (entry, itemPath) => parseBlock(entry, itemPath))
    : [];
  return { ...metadata, id, title, position, topics, blocks } as WorkingLesson;
}

function parseModule(raw: unknown, path: Path): WorkingModule {
  const moduleData = expectObject(raw, path);
  checkKeys(moduleData, path, ["id", "title", "position"], [
    "lessons",
    "objectives",
    "prerequisites",
    "estimated_minutes",
    "difficulty",
  ]);
  const metadata = parseMetadataFields(moduleData, path);
  const id = uuidAt(moduleData.id, [...path, "id"]);
  const title = stringAt(moduleData.title, [...path, "title"], { min: 1, max: 1000 });
  const position = intAt(moduleData.position, [...path, "position"], { min: 0 });
  const lessons = has(moduleData, "lessons")
    ? arrayAt(moduleData.lessons, [...path, "lessons"], { max: 1000 }, (entry, itemPath) => parseLesson(entry, itemPath))
    : [];
  return { ...metadata, id, title, position, lessons } as WorkingModule;
}

function parseMetadataPatch(raw: unknown, path: Path, withTopics = false): JsonRecord {
  const patch = expectObject(raw, path);
  checkKeys(
    patch,
    path,
    [],
    withTopics
      ? ["title", "objectives", "prerequisites", "estimated_minutes", "difficulty", "topics"]
      : ["title", "objectives", "prerequisites", "estimated_minutes", "difficulty"],
  );
  const out: JsonRecord = {};
  if (has(patch, "title")) {
    out.title = patch.title === null ? null : stringAt(patch.title, [...path, "title"], { min: 1, max: 1000 });
  }
  if (has(patch, "objectives")) {
    out.objectives = patch.objectives === null
      ? null
      : stringListAt(patch.objectives, [...path, "objectives"], 100);
  }
  if (has(patch, "prerequisites")) {
    out.prerequisites = patch.prerequisites === null
      ? null
      : uuidListAt(patch.prerequisites, [...path, "prerequisites"], 100);
  }
  if (has(patch, "estimated_minutes")) {
    out.estimated_minutes = patch.estimated_minutes === null
      ? null
      : intAt(patch.estimated_minutes, [...path, "estimated_minutes"], { min: 1, max: 100000 });
  }
  if (has(patch, "difficulty")) {
    out.difficulty = patch.difficulty === null
      ? null
      : stringAt(patch.difficulty, [...path, "difficulty"], { literal: LEVELS });
  }
  if (withTopics && has(patch, "topics")) {
    out.topics = patch.topics === null
      ? null
      : arrayAt(patch.topics, [...path, "topics"], { max: 5 }, (entry, itemPath) =>
          stringAt(entry, itemPath, { max: 40 }),
        );
  }
  return out;
}

function defaultLicense(): JsonRecord {
  return { id: "all-rights-reserved", attribution: [], allow_edit: true, allow_remix: false, allow_export: false };
}

function parseLicense(raw: unknown, path: Path): JsonRecord {
  const license = expectObject(raw, path);
  checkKeys(license, path, [], ["id", "attribution", "allow_edit", "allow_remix", "allow_export"]);
  return {
    id: has(license, "id") ? stringAt(license.id, [...path, "id"], { min: 1, max: 100 }) : "all-rights-reserved",
    attribution: has(license, "attribution")
      ? stringListAt(license.attribution, [...path, "attribution"], 100)
      : [],
    allow_edit: has(license, "allow_edit") ? boolAt(license.allow_edit, [...path, "allow_edit"]) : true,
    allow_remix: has(license, "allow_remix") ? boolAt(license.allow_remix, [...path, "allow_remix"]) : false,
    allow_export: has(license, "allow_export") ? boolAt(license.allow_export, [...path, "allow_export"]) : false,
  };
}

function defaultAssessmentPolicy(): JsonRecord {
  return { max_attempts: 3, feedback: "immediate" };
}

function parseAssessmentPolicy(raw: unknown, path: Path): JsonRecord {
  const policy = expectObject(raw, path);
  checkKeys(policy, path, [], ["max_attempts", "feedback"]);
  return {
    max_attempts: has(policy, "max_attempts")
      ? intAt(policy.max_attempts, [...path, "max_attempts"], { min: 1, max: 100 })
      : 3,
    feedback: has(policy, "feedback")
      ? stringAt(policy.feedback, [...path, "feedback"], { literal: ["immediate", "after_completion"] })
      : "immediate",
  };
}

function checkUniquePositions(items: ReadonlyArray<{ position: number }>, path: Path) {
  const positions = items.map(item => item.position);
  if (new Set(positions).size !== positions.length) fail(path);
}

/**
 * Validates and serialises content exactly as CourseInput.model_validate(...).
 * model_dump(mode="json", exclude_none=True) does on the server: defaults are
 * filled, nulls are dropped, and modules/lessons are ordered by position.
 */
function normalizeCourse(raw: unknown): CourseContent {
  const course = expectObject(raw, []);
  checkKeys(course, [], ["title"], [
    "description",
    "cover_asset_id",
    "topic",
    "level",
    "language",
    "visibility",
    "modules",
    "objectives",
    "prerequisites",
    "estimated_minutes",
    "license",
    "assessment_policy",
  ]);
  const title = stringAt(course.title, ["title"], { min: 1, max: 1000 });
  const description = has(course, "description")
    ? stringAt(course.description, ["description"], { max: 20000 })
    : "";
  const coverAssetId = has(course, "cover_asset_id") && course.cover_asset_id !== null
    ? uuidAt(course.cover_asset_id, ["cover_asset_id"])
    : undefined;
  const topic = has(course, "topic") ? stringAt(course.topic, ["topic"], { max: 60 }) : "";
  const level = has(course, "level")
    ? stringAt(course.level, ["level"], { literal: LEVELS })
    : "beginner";
  const language = has(course, "language")
    ? stringAt(course.language, ["language"], { min: 1, max: 20 })
    : "en";
  const visibility = has(course, "visibility")
    ? stringAt(course.visibility, ["visibility"], { literal: VISIBILITIES })
    : "private";
  const objectives = has(course, "objectives") ? stringListAt(course.objectives, ["objectives"], 100) : [];
  const prerequisites = has(course, "prerequisites")
    ? uuidListAt(course.prerequisites, ["prerequisites"], 100)
    : [];
  const estimatedMinutes = has(course, "estimated_minutes") && course.estimated_minutes !== null
    ? intAt(course.estimated_minutes, ["estimated_minutes"], { min: 1, max: 100000 })
    : undefined;
  const modules = has(course, "modules")
    ? arrayAt(course.modules, ["modules"], { max: 1000 }, (entry, path) => parseModule(entry, path))
    : [];
  const license = has(course, "license") ? parseLicense(course.license, ["license"]) : defaultLicense();
  const assessmentPolicy = has(course, "assessment_policy")
    ? parseAssessmentPolicy(course.assessment_policy, ["assessment_policy"])
    : defaultAssessmentPolicy();

  const ids: string[] = [];
  const outline = new Set<string>();
  for (const mod of modules) {
    ids.push(mod.id);
    outline.add(mod.id);
    for (const lesson of mod.lessons) {
      ids.push(lesson.id);
      outline.add(lesson.id);
      for (const block of lesson.blocks) ids.push(block.id);
    }
  }
  if (new Set(ids).size !== ids.length) fail([]);

  checkUniquePositions(modules, ["modules"]);
  modules.forEach((mod, index) => checkUniquePositions(mod.lessons, ["modules", index, "lessons"]));

  for (const prerequisite of prerequisites) {
    if (!outline.has(prerequisite)) fail([]);
  }
  for (const mod of modules) {
    for (const prerequisite of mod.prerequisites as string[]) {
      if (!outline.has(prerequisite)) fail([]);
    }
    for (const lesson of mod.lessons) {
      for (const prerequisite of lesson.prerequisites as string[]) {
        if (!outline.has(prerequisite)) fail([]);
      }
    }
  }

  const sortedModules = [...modules]
    .sort((left, right) => left.position - right.position)
    .map(mod => ({
      ...mod,
      lessons: [...mod.lessons].sort((left, right) => left.position - right.position),
    }));

  return {
    objectives,
    prerequisites,
    ...(estimatedMinutes !== undefined ? { estimated_minutes: estimatedMinutes } : {}),
    ...(coverAssetId !== undefined ? { cover_asset_id: coverAssetId } : {}),
    topic,
    level,
    language,
    visibility,
    title,
    description,
    modules: sortedModules,
    license,
    assessment_policy: assessmentPolicy,
  } as unknown as CourseContent;
}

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
 * Applies draft operations in order to a copy of content. Stops at the first
 * failing operation and throws OpError(index, code), mirroring courses/ops.py.
 */
export function applyOps(content: CourseContent, ops: ReadonlyArray<DraftOp>): CourseContent {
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
