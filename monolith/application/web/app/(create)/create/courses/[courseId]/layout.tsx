import { StudioCourseShell } from "@/features/studio/StudioCourseShell";

export default async function StudioCourseLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;
  return <StudioCourseShell courseId={courseId}>{children}</StudioCourseShell>;
}
