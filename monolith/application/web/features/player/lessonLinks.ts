export type LessonLinkMode = "lesson" | "tutor";

/** The lesson route, carrying an explicit view mode when one was requested. */
export function lessonHref(
  enrollmentId: string,
  lessonId: string,
  mode?: LessonLinkMode,
): string {
  const path = `/learn/courses/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(lessonId)}`;
  return mode ? `${path}?mode=${encodeURIComponent(mode)}` : path;
}
