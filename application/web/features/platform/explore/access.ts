// Shapes returned by GET /api/v1/courses/accessible and GET /api/v1/enrollments.
// Only fields the API returns are listed here.

export interface AccessibleCourse {
  id: string;
  title: string;
  creator_display_name: string | null;
  module_count: number;
  enrolled: boolean;
  grant_source: "enrolled" | "shared";
  // Published release a viewer can enroll in. Null when the course has no release to enroll in.
  release_id: string | null;
}

export interface EnrollmentSummary {
  id: string;
  course_id: string;
  progress_percent: number;
  resume_lesson_id: string | null;
}
