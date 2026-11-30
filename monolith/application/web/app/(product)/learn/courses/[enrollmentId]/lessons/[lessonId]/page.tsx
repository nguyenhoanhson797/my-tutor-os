import { LessonExperience } from "@/features/tutor/LessonExperience";
import { a2uiEnabled } from "@/lib/a2ui";

export default async function LessonPage({
  params,
  searchParams,
}: {
  params: Promise<{ enrollmentId: string; lessonId: string }>;
  searchParams: Promise<{ mode?: string }>;
}) {
  const [{ enrollmentId, lessonId }, query] = await Promise.all([params, searchParams]);
  return (
    <LessonExperience
      enrollmentId={enrollmentId}
      lessonId={lessonId}
      a2uiEnabled={a2uiEnabled()}
      // The lesson page is the default and the learner's last choice is remembered (owner
      // direction 2026-11-07, superseding 2026-11-04). `?mode=` overrides for this visit only.
      initialMode={query.mode === "lesson" || query.mode === "tutor" ? query.mode : undefined}
    />
  );
}
