"use client";

import { LessonSessionProvider } from "./useLessonSession";
import { LessonLayout } from "./LessonLayout";

export { LessonLayout } from "./LessonLayout";

/**
 * The lesson route's entry point. The session lives here so a future mode
 * switch can mount a different layout over the same store.
 */
export function LessonPlayer({
  enrollmentId,
  lessonId,
}: {
  enrollmentId: string;
  lessonId: string;
}) {
  return (
    <LessonSessionProvider enrollmentId={enrollmentId} lessonId={lessonId}>
      <LessonLayout />
    </LessonSessionProvider>
  );
}
