import type { AuthorBlock, BlockType } from "@/features/platform/contracts";
import type { CourseContent, DraftLessonContent, DraftModuleContent } from "./draft/applyOps";

export const BLOCK_TYPES: BlockType[] = [
  "heading",
  "rich_text",
  "callout",
  "divider",
  "quote",
  "image",
  "file_embed",
  "video",
  "code",
  "diagram",
  "quiz.single_choice",
  "quiz.multiple_choice",
  "quiz.true_false",
  "quiz.fill_blank",
  "flashcards",
  "reflection",
];

export const QUIZ_TYPES = new Set<BlockType>([
  "quiz.single_choice",
  "quiz.multiple_choice",
  "quiz.true_false",
  "quiz.fill_blank",
]);

export type PaletteGroup = "content" | "interactive" | "media" | "advanced";

export interface PaletteSection {
  key: PaletteGroup;
  label: string;
  types: BlockType[];
}

/** Block Library grouping (builder mockup, 2026-11-04). */
export const PALETTE_SECTIONS: PaletteSection[] = [
  {
    key: "content",
    label: "Content",
    types: ["rich_text", "heading", "callout", "divider", "quote"],
  },
  {
    key: "interactive",
    label: "Interactive",
    types: [
      "quiz.single_choice",
      "quiz.multiple_choice",
      "quiz.true_false",
      "quiz.fill_blank",
      "flashcards",
      "reflection",
    ],
  },
  { key: "media", label: "Media", types: ["image", "video", "file_embed"] },
  { key: "advanced", label: "Advanced", types: ["code", "diagram"] },
];

/** Palette order from the plan: Text, Image, Quiz, Flashcard, Callout, then More. */
export const PALETTE_PRIMARY: BlockType[] = [
  "rich_text",
  "image",
  "quiz.single_choice",
  "flashcards",
  "callout",
];

export const PALETTE_MORE: BlockType[] = BLOCK_TYPES.filter(
  type => !PALETTE_PRIMARY.includes(type),
);

export const BLOCK_LABELS: Record<BlockType, string> = {
  heading: "Heading",
  rich_text: "Text block",
  callout: "Callout block",
  divider: "Divider",
  quote: "Quote",
  image: "Image block",
  file_embed: "File block",
  video: "Video block",
  code: "Code block",
  diagram: "Diagram block",
  "quiz.single_choice": "Quiz block",
  "quiz.multiple_choice": "Multiple choice quiz",
  "quiz.true_false": "True or false quiz",
  "quiz.fill_blank": "Fill in the blank quiz",
  flashcards: "Flashcard block",
  reflection: "Reflection block",
};

export const PALETTE_DESCRIPTIONS: Partial<Record<BlockType, string>> = {
  rich_text: "Rich text and formatting",
  heading: "Section titles",
  divider: "A visual break between sections",
  quote: "A highlighted quotation",
  image: "Images and diagrams",
  "quiz.single_choice": "Multiple choice, true/false, etc.",
  flashcards: "Interactive flashcards",
  callout: "Important notes and tips",
};

function newId(): string {
  return crypto.randomUUID();
}

/**
 * Creates a draft-valid block. `video` is intentionally excluded: the content
 * registry rejects a video without a source, so the palette asks for a URL
 * first and uses `createVideoBlock`. New image and file blocks keep a null
 * asset id: the draft saves and publish reports `asset_required` (G2/G3).
 */
export function createBlock(type: BlockType): AuthorBlock {
  const options = [
    { id: newId(), text: "First option" },
    { id: newId(), text: "Second option" },
  ];
  const block = (data: AuthorBlock["data"]) =>
    ({ id: newId(), type, schemaVersion: 1, data, visibility: "learner" }) as AuthorBlock;
  switch (type) {
    case "heading":
      return block({ text: "New heading", level: 2 });
    case "rich_text":
      return block({ markdown: "Write your explanation here." });
    case "callout":
      return block({ markdown: "A key takeaway", variant: "info" });
    case "divider":
      return block({});
    case "quote":
      return block({ markdown: "A quotation worth remembering." });
    case "image":
      return block({ asset_id: null, alt: "Describe the image" });
    case "file_embed":
      return block({ asset_id: null, title: "Learning resource" });
    case "video":
      // Guarded by the video dialog; a source is required by the registry.
      return block({ title: "Lesson video" });
    case "code":
      return block({ code: "", language: "text" });
    case "diagram":
      return block({
        source: "graph LR\n  Request --> Response",
        format: "mermaid",
        alt: "Request flows to response",
      });
    case "quiz.single_choice":
      return block({
        prompt: "Your question",
        options,
        answer: { option_id: options[0].id },
      });
    case "quiz.multiple_choice":
      return block({
        prompt: "Choose all correct options",
        options,
        answer: { option_ids: [options[0].id] },
        scoring: "all_or_nothing",
      });
    case "quiz.true_false":
      return block({ prompt: "Your statement", answer: { value: true } });
    case "quiz.fill_blank":
      return block({
        prompt: "Complete the sentence",
        answer: {
          accepted: ["answer"],
          case_sensitive: false,
          trim: true,
          collapse_whitespace: true,
        },
      });
    case "flashcards":
      return block({ cards: [{ id: newId(), front: "Question", back: "Answer" }] });
    case "reflection":
      return block({ prompt: "What did you learn?" });
  }
}

/** A video block is only created once the author provides a safe URL. */
export function createVideoBlock(url: string, title: string): AuthorBlock {
  return {
    id: newId(),
    type: "video",
    schemaVersion: 1,
    data: { url, title },
    visibility: "learner",
  } as AuthorBlock;
}

export function duplicateBlock(block: AuthorBlock): AuthorBlock {
  return { ...structuredClone(block), id: newId() };
}

export function createLesson(title: string, position: number): DraftLessonContent {
  return {
    id: newId(),
    title,
    position,
    objectives: [],
    prerequisites: [],
    topics: [],
    blocks: [],
  };
}

export function createModule(title: string, position: number): DraftModuleContent {
  return {
    id: newId(),
    title,
    position,
    objectives: [],
    prerequisites: [],
    lessons: [],
  };
}

export interface OutlineLesson {
  lesson: DraftLessonContent;
  module: DraftModuleContent;
  moduleIndex: number;
  index: number;
}

export function allLessons(content: CourseContent | null): OutlineLesson[] {
  if (!content) return [];
  return content.modules.flatMap((module, moduleIndex) =>
    module.lessons.map((lesson, index) => ({ lesson, module, moduleIndex, index })),
  );
}

export function findLesson(
  content: CourseContent | null,
  lessonId: string | null,
): OutlineLesson | null {
  if (!content || !lessonId) return null;
  return allLessons(content).find(entry => entry.lesson.id === lessonId) ?? null;
}

export function findBlock(
  content: CourseContent | null,
  blockId: string | null,
): { block: AuthorBlock; lesson: DraftLessonContent; index: number } | null {
  if (!content || !blockId) return null;
  for (const mod of content.modules) {
    for (const lesson of mod.lessons) {
      const index = lesson.blocks.findIndex(block => block.id === blockId);
      if (index >= 0) return { block: lesson.blocks[index], lesson, index };
    }
  }
  return null;
}

/** "Assessment" means a lesson whose learner-visible blocks are all quizzes. */
export function lessonKind(lesson: DraftLessonContent): "assessment" | "lesson" {
  if (lesson.blocks.length === 0) return "lesson";
  return lesson.blocks.every(block => QUIZ_TYPES.has(block.type)) ? "assessment" : "lesson";
}

export function moduleSummary(module: DraftModuleContent): {
  lessons: number;
  assessments: number;
} {
  return {
    lessons: module.lessons.length,
    assessments: module.lessons.filter(lesson => lessonKind(lesson) === "assessment").length,
  };
}

export function blockLabel(type: BlockType): string {
  return BLOCK_LABELS[type];
}

export function isQuiz(type: BlockType): boolean {
  return QUIZ_TYPES.has(type);
}

/** Updates just the data payload while preserving the block envelope. */
export function withBlockData(block: AuthorBlock, data: AuthorBlock["data"]): AuthorBlock {
  return { ...block, data } as AuthorBlock;
}
