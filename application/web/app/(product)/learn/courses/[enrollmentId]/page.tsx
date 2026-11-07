import { CourseOverviewPage } from "@/features/my-courses/CourseOverviewPage";

export default async function CourseOverviewRoute({
  params,
}: {
  params: Promise<{ enrollmentId: string }>;
}) {
  const { enrollmentId } = await params;
  return <CourseOverviewPage enrollmentId={enrollmentId} />;
}
