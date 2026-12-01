export interface SessionView {
  user: { id: string; email: string; display_name: string; email_verified?: boolean; local_owner?: boolean } | null;
  tenant: { id: string; name: string; kind: string } | null;
  memberships: { tenant_id: string; name: string; role: string }[];
  csrf_token: string;
  permissions?: string[];
}
export interface PageResult<T> { items: T[]; next_cursor: string | null }
export interface AssetView { id: string; url: string; mime_type: string; size_bytes: number; expires_at: string | null }
export interface BlockData {
  heading: { text: string; level: 2 | 3 | 4 };
  rich_text: { markdown: string };
  callout: { title?: string; markdown: string; variant: "info" | "warning" | "success" | "definition" };
  divider: Record<string, never>;
  quote: { markdown: string; attribution?: string };
  image: { asset_id: string | null; alt: string; decorative?: boolean; caption?: string };
  file_embed: { asset_id: string | null; title: string };
  video: { asset_id?: string; url?: string; title: string; transcript?: string; captions_asset_id?: string };
  code: { code: string; language: string; caption?: string };
  diagram: { source: string; format: "mermaid"; alt: string };
  "quiz.single_choice": { prompt: string; options: { id: string; text: string }[]; answer: { option_id: string }; explanation?: string };
  "quiz.multiple_choice": { prompt: string; options: { id: string; text: string }[]; answer: { option_ids: string[] }; scoring: "all_or_nothing"; explanation?: string };
  "quiz.true_false": { prompt: string; answer: { value: boolean }; explanation?: string };
  "quiz.fill_blank": { prompt: string; answer: { accepted: string[]; case_sensitive: boolean; trim: boolean; collapse_whitespace: boolean }; explanation?: string };
  flashcards: { cards: { id: string; front: string; back: string }[] };
  reflection: { prompt: string; placeholder?: string };
}
export type BlockType = keyof BlockData;
export interface BlockEnvelope<T extends BlockType, D> {
  id: string; type: T; schemaVersion: 1; data: D;
  presentation?: { tone?: string };
  completionPolicy?: { mode: "view" | "answer" | "manual"; required: boolean };
  sourceRefs?: { source_id: string; anchor?: string }[];
  visibility?: "learner" | "instructor";
}
export type AuthorBlock = { [T in BlockType]: BlockEnvelope<T, BlockData[T]> }[BlockType];
export type Block = AuthorBlock;
export type LearnerBlock = { [T in BlockType]: BlockEnvelope<T, Omit<BlockData[T], "answer" | "explanation">> }[BlockType];
export type AssessmentResponse = { option_id: string } | { option_ids: string[] } | { value: boolean } | { text: string };
export interface AssessmentFeedback { message: string; correct?: boolean; explanation?: string }
export interface InstructionMetadata { objectives?: string[]; prerequisites?: string[]; estimated_minutes?: number | null }
export interface DraftLesson extends InstructionMetadata { id: string; title: string; position: number; blocks: AuthorBlock[] }
export interface DraftModule extends InstructionMetadata { id: string; title: string; position: number; lessons: DraftLesson[] }
export interface AssessmentPolicy { max_attempts: number; feedback: "immediate" | "after_completion" }
export interface CourseLicense { id: string; attribution: string[]; allow_edit: boolean; allow_remix: boolean; allow_export: boolean }
export interface CourseDraft extends InstructionMetadata { id: string; tenant_id: string; title: string; description: string; revision: number; modules: DraftModule[]; assessment_policy?: AssessmentPolicy; license?: CourseLicense; imported?: boolean }
export interface ReleaseSummary { id: string; course_id: string; release_number: number; content_hash: string; published_at: string; title?: string }
export interface CourseRelease { id: string; course_id: string; title: string; description: string; release_number: number; content_hash: string; published_at: string; modules: { id: string; title: string; position: number; lessons: { id: string; title: string; position: number; blocks: LearnerBlock[] }[] }[] }
export interface ValidationIssue { lesson_id?: string; block_id?: string; path: string; code: string; message: string }

/** Defense in depth for local preview; publication still requires server validation/projection. */
export function projectLearnerBlocks(blocks: ReadonlyArray<AuthorBlock | LearnerBlock>): LearnerBlock[] {
  function strip(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(strip);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "answer" && key !== "explanation").map(([key, item]) => [key, strip(item)]));
    return value;
  }
  return blocks.filter(block => block.visibility !== "instructor").map(block => ({ ...block, data: strip(block.data) })) as LearnerBlock[];
}
