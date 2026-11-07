import type { LearnerBlock } from "@/features/platform/contracts";
import type { AttemptView } from "@/features/learner-home/types";

/**
 * The transcript composes its teaching blocks from data that already exists.
 * Nothing here invents a duration, a question, or a claim the server did not
 * make: the plan counts the lesson's own blocks, practice uses the lesson's own
 * quiz blocks, and navigation comes from the release outline.
 */

export interface LessonStep {
  index: number;
  moduleTitle?: string;
  next?: { id: string; title: string };
  previous?: { id: string; title: string };
}

export function lessonStep(
  outline: { id: string; title: string; moduleTitle: string }[],
  lessonId: string,
): LessonStep {
  const index = outline.findIndex(lesson => lesson.id === lessonId);
  if (index < 0) return { index: -1 };
  return {
    index,
    moduleTitle: outline[index].moduleTitle,
    next: outline[index + 1]
      ? { id: outline[index + 1].id, title: outline[index + 1].title }
      : undefined,
    previous: outline[index - 1]
      ? { id: outline[index - 1].id, title: outline[index - 1].title }
      : undefined,
  };
}

/** The first quiz the learner has not answered yet, or the first one when all are answered. */
export function practiceStart(
  quizzes: LearnerBlock[],
  attempts: Record<string, AttemptView>,
): number {
  const firstOpen = quizzes.findIndex(block => !attempts[block.id]);
  return firstOpen >= 0 ? firstOpen : 0;
}

export function answeredCount(
  quizzes: LearnerBlock[],
  attempts: Record<string, AttemptView>,
): number {
  return quizzes.filter(block => !!attempts[block.id]).length;
}

export function percent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.round((done / total) * 100));
}
