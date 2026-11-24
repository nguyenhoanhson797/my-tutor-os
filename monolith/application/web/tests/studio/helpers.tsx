import { App } from "antd";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import type { AuthorBlock, BlockType } from "@/shared/contracts/platform";
import type { CourseDraftController } from "@/features/studio/draft/useCourseDraft";
import type {
  CourseContent,
  DraftLessonContent,
  DraftModuleContent,
} from "@/features/studio/draft/applyOps";
import { StudioProvider, firstLessonId } from "@/features/studio/StudioContext";

export function block(
  id: string,
  type: BlockType,
  data: AuthorBlock["data"],
): AuthorBlock {
  return { id, type, schemaVersion: 1, data, visibility: "learner" } as AuthorBlock;
}

export function lesson(
  id: string,
  title: string,
  position: number,
  blocks: AuthorBlock[] = [],
): DraftLessonContent {
  return {
    id,
    title,
    position,
    blocks,
    objectives: [],
    prerequisites: [],
    topics: [],
  };
}

export function module(
  id: string,
  title: string,
  position: number,
  lessons: DraftLessonContent[],
): DraftModuleContent {
  return {
    id,
    title,
    position,
    lessons,
    objectives: [],
    prerequisites: [],
  };
}

export function contentOf(modules: DraftModuleContent[]): CourseContent {
  return {
    title: "Course title",
    description: "",
    topic: "",
    level: "beginner",
    language: "en",
    visibility: "private",
    objectives: [],
    prerequisites: [],
    modules,
    license: {
      id: "all-rights-reserved",
      attribution: [],
      allow_edit: true,
      allow_remix: false,
      allow_export: false,
    },
    assessment_policy: { max_attempts: 3, feedback: "immediate" },
  };
}

export function makeDraft(content: CourseContent | null): CourseDraftController {
  return {
    content,
    revision: 1,
    status: "saved",
    dispatch: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    canUndo: false,
    canRedo: false,
    flush: vi.fn().mockResolvedValue(undefined),
    sync: vi.fn().mockResolvedValue(undefined),
    rejected: [],
    error: null,
    discardRejected: vi.fn(),
  };
}

export interface WorkspaceOptions {
  content: CourseContent | null;
  draft?: CourseDraftController;
  lessonId?: string | null;
  blockId?: string | null;
  selectLesson?: (id: string | null) => void;
  selectBlock?: (id: string | null) => void;
  reload?: () => void;
  sync?: () => Promise<void>;
}

export function workspace(ui: React.ReactElement, options: WorkspaceOptions) {
  const draft = options.draft ?? makeDraft(options.content);
  return (
    <App>
      <StudioProvider
        courseId="course"
        draft={draft}
        lessonId={options.lessonId ?? firstLessonId(options.content)}
        blockId={options.blockId ?? null}
        selectLesson={options.selectLesson ?? vi.fn()}
        selectBlock={options.selectBlock ?? vi.fn()}
        reload={options.reload ?? vi.fn()}
        sync={options.sync ?? vi.fn().mockResolvedValue(undefined)}
      >
        {ui}
      </StudioProvider>
    </App>
  );
}

export function renderWorkspace(
  ui: React.ReactElement,
  options: {
    content: CourseContent | null;
    draft?: CourseDraftController;
    lessonId?: string | null;
    blockId?: string | null;
    selectLesson?: (id: string | null) => void;
    selectBlock?: (id: string | null) => void;
    reload?: () => void;
    sync?: () => Promise<void>;
  },
) {
  const draft = options.draft ?? makeDraft(options.content);
  return { draft, ...render(workspace(ui, { ...options, draft })) };
}
