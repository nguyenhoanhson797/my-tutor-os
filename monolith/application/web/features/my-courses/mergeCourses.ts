import type { EnrollmentSummaryView } from "@/features/learner-home/types";
import { courseEditHref } from "@/features/studio/links";
import type { AuthoredCourse } from "@/features/studio/useAuthoredCourses";

/** One row of My Courses: an enrollment (maybe also editable) or a course only authored. */
export type CourseRow =
  | { kind: "enrollment"; enrollment: EnrollmentSummaryView; editHref: string | null }
  | { kind: "created"; authored: AuthoredCourse; editHref: string };

/**
 * One row per course. Enrollments keep their order and carry an Edit target when the
 * Studio read lists the same course id; authored courses nobody is enrolled in follow,
 * in their order. "Appears in the authored list" is the only editability signal.
 */
export function mergeCourseRows(
  enrollments: EnrollmentSummaryView[],
  authored: AuthoredCourse[],
): CourseRow[] {
  const editable = new Set(authored.map(item => item.course.id));
  const enrolledCourseIds = new Set(enrollments.map(enrollment => enrollment.course_id));
  return [
    ...enrollments.map(
      (enrollment): CourseRow => ({
        kind: "enrollment",
        enrollment,
        editHref: editable.has(enrollment.course_id) ? courseEditHref(enrollment.course_id) : null,
      }),
    ),
    ...authored
      .filter(item => !enrolledCourseIds.has(item.course.id))
      .map(
        (item): CourseRow => ({
          kind: "created",
          authored: item,
          editHref: courseEditHref(item.course.id),
        }),
      ),
  ];
}
