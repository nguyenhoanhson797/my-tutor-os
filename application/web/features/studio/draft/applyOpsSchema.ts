import { decodeHTML } from "entities";

import type {
  CourseContent,
  JsonRecord,
  Path,
  WorkingBlock,
  WorkingCourse,
  WorkingLesson,
  WorkingModule,
} from "./applyOpsTypes";
import { CheckError } from "./applyOpsTypes";

export function fail(path: Path): never {
  throw new CheckError(path);
}

export function has(record: JsonRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function expectObject(value: unknown, path: Path): JsonRecord {
  if (!isRecord(value)) fail(path);
  return value;
}

export function checkKeys(record: JsonRecord, path: Path, required: readonly string[], optional: readonly string[]) {
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) fail([...path, key]);
  }
  for (const key of required) {
    if (!has(record, key)) fail([...path, key]);
  }
}

export function stringAt(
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

export function intAt(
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

export function boolAt(value: unknown, path: Path): boolean {
  if (typeof value !== "boolean") fail(path);
  return value;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuidAt(value: unknown, path: Path): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) fail(path);
  return value.toLowerCase();
}

export function arrayAt<T>(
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

export function stringListAt(value: unknown, path: Path, max?: number): string[] {
  return arrayAt(value, path, { max }, (entry, itemPath) => stringAt(entry, itemPath));
}

export function uuidListAt(value: unknown, path: Path, max?: number): string[] {
  return arrayAt(value, path, { max }, (entry, itemPath) => uuidAt(entry, itemPath));
}

export function safeMarkdown(markdown: string, path: Path) {
  // Python uses html.unescape, which resolves the full HTML5 named-entity set
  // (for example &colon;). decodeHTML is the matching complete decoder.
  const decoded = decodeHTML(markdown);
  if (/<\s*\/?\s*[a-z!]|(?:javascript|vbscript|data)\s*:/i.test(decoded)) fail(path);
  if (/\]\(\s*(?:https?:)?\/\//i.test(decoded) && /!\[[^\]]*\]\(/i.test(decoded)) fail(path);
}

const DIAGRAM_UNSAFE =
  /\b(?:click|href|callback|call|classDef|style|linkStyle)\b|%%\s*\{|<|>|javascript:|https?:\/\//i;

export function safeDiagram(source: string, path: Path) {
  if (!DIAGRAM_UNSAFE.test(source)) return;
  const cleaned = source.replace(/-->|==>|-.->|<-->|<--/g, "");
  if (DIAGRAM_UNSAFE.test(cleaned)) fail(path);
}

const VIDEO_HOSTS = new Set(["www.youtube.com", "www.youtube-nocookie.com", "player.vimeo.com"]);

export function safeVideoUrl(url: string, path: Path) {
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

export function parseOption(raw: unknown, path: Path): JsonRecord {
  const option = expectObject(raw, path);
  checkKeys(option, path, ["id", "text"], []);
  return {
    id: stringAt(option.id, [...path, "id"], { min: 1, max: 100 }),
    text: stringAt(option.text, [...path, "text"], { min: 1, max: 5000 }),
  };
}

export function parseSingleAnswer(raw: unknown, path: Path): JsonRecord {
  const answer = expectObject(raw, path);
  checkKeys(answer, path, ["option_id"], []);
  return { option_id: stringAt(answer.option_id, [...path, "option_id"]) };
}

export function parseOptionalString(
  record: JsonRecord,
  key: string,
  path: Path,
  options: { max?: number } = {},
): string | undefined {
  if (!has(record, key) || record[key] === null) return undefined;
  return stringAt(record[key], [...path, key], options);
}

export function parseBlockData(type: string, raw: unknown, path: Path): JsonRecord {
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

export function parsePresentation(raw: unknown, path: Path): JsonRecord {
  const record = expectObject(raw, path);
  checkKeys(record, path, [], ["tone"]);
  const out: JsonRecord = {};
  if (has(record, "tone") && record.tone !== null) {
    out.tone = stringAt(record.tone, [...path, "tone"], { literal: ["neutral", "muted", "accent"] });
  }
  return out;
}

export function parseCompletionPolicy(raw: unknown, path: Path): JsonRecord {
  const record = expectObject(raw, path);
  checkKeys(record, path, ["mode", "required"], []);
  return {
    mode: stringAt(record.mode, [...path, "mode"], { literal: ["view", "answer", "manual"] }),
    required: boolAt(record.required, [...path, "required"]),
  };
}

export function parseSourceRef(raw: unknown, path: Path): JsonRecord {
  const record = expectObject(raw, path);
  checkKeys(record, path, ["source_id"], ["anchor"]);
  const sourceId = stringAt(record.source_id, [...path, "source_id"], { min: 1, max: 1000 });
  const anchor = parseOptionalString(record, "anchor", path);
  return { source_id: sourceId, ...(anchor !== undefined ? { anchor } : {}) };
}

export function parseBlock(raw: unknown, path: Path): WorkingBlock {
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

export function parseMetadataFields(record: JsonRecord, path: Path): JsonRecord {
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

export function parseLesson(raw: unknown, path: Path): WorkingLesson {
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

export function parseModule(raw: unknown, path: Path): WorkingModule {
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

export function parseMetadataPatch(raw: unknown, path: Path, withTopics = false): JsonRecord {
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

export function defaultLicense(): JsonRecord {
  return { id: "all-rights-reserved", attribution: [], allow_edit: true, allow_remix: false, allow_export: false };
}

export function parseLicense(raw: unknown, path: Path): JsonRecord {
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

export function defaultAssessmentPolicy(): JsonRecord {
  return { max_attempts: 3, feedback: "immediate" };
}

export function parseAssessmentPolicy(raw: unknown, path: Path): JsonRecord {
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

export function checkUniquePositions(items: ReadonlyArray<{ position: number }>, path: Path) {
  const positions = items.map(item => item.position);
  if (new Set(positions).size !== positions.length) fail(path);
}

/**
 * Validates and serialises content exactly as CourseInput.model_validate(...).
 * model_dump(mode="json", exclude_none=True) does on the server: defaults are
 * filled, nulls are dropped, and modules/lessons are ordered by position.
 */
export function normalizeCourse(raw: unknown): CourseContent {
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

