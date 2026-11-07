import type { ValidationIssue } from "@/features/platform/contracts";
import type { CourseContent } from "./draft/applyOps";
import { findBlock, findLesson } from "./model";

/** Maps a validation issue path to the builder block (or lesson) it belongs to. */
export function issueHref(
  courseId: string,
  issue: ValidationIssue,
  content: CourseContent | null,
): string {
  const base = `/create/courses/${encodeURIComponent(courseId)}/builder`;
  if (issue.block_id) {
    const found = findBlock(content, issue.block_id);
    if (found) return `${base}?lesson=${found.lesson.id}&block=${found.block.id}`;
  }
  const asBlock = findBlock(content, issue.path);
  if (asBlock) return `${base}?lesson=${asBlock.lesson.id}&block=${asBlock.block.id}`;
  const asLesson = findLesson(content, issue.lesson_id ?? issue.path);
  if (asLesson) return `${base}?lesson=${asLesson.lesson.id}`;
  return base;
}
