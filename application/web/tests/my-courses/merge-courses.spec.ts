import { describe, expect, it } from "vitest";

import { mergeCourseRows } from "@/features/my-courses/mergeCourses";
import type { EnrollmentSummaryView } from "@/features/learner-home/types";
import type { AuthoredCourse } from "@/features/studio/useAuthoredCourses";

const enrollment = (id: string, courseId: string): EnrollmentSummaryView => ({
  id,
  release_id: `release-${courseId}`,
  course_id: courseId,
  learner_id: "user-1",
  status: "active",
  resume_lesson_id: null,
  completed_lesson_ids: [],
  progress_percent: 0,
  current_lesson_id: null,
  current_lesson_title: null,
  module_title: null,
  percent: 0,
  last_activity_at: null,
  counts: { modules: 0, lessons: 0, assessments: 0 },
});

const authored = (courseId: string): AuthoredCourse => ({
  course: { id: courseId, title: `Course ${courseId}`, description: "", modules: [] } as unknown as AuthoredCourse["course"],
  latestRelease: null,
  listing: null,
});

describe("mergeCourseRows — one row per course", () => {
  it("shows a course both enrolled and created once, as the enrollment row with an Edit target", () => {
    const rows = mergeCourseRows([enrollment("e1", "c1")], [authored("c1")]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "enrollment",
      editHref: "/create/courses/c1/builder",
    });
  });

  it("appends an authored course nobody is enrolled in after every enrollment", () => {
    const rows = mergeCourseRows(
      [enrollment("e1", "c1"), enrollment("e2", "c2")],
      [authored("c9"), authored("c2")],
    );
    expect(rows.map(row => (row.kind === "enrollment" ? row.enrollment.id : row.authored.course.id))).toEqual([
      "e1",
      "e2",
      "c9",
    ]);
    expect(rows[2]).toMatchObject({ kind: "created", editHref: "/create/courses/c9/builder" });
  });

  it("gives an enrollment for a course the user cannot edit no Edit target", () => {
    const rows = mergeCourseRows([enrollment("e1", "c1")], [authored("other")]);
    expect(rows[0]).toMatchObject({ kind: "enrollment", editHref: null });
  });

  it("returns the enrollments unchanged when nothing is authored", () => {
    const enrollments = [enrollment("e1", "c1"), enrollment("e2", "c2")];
    const rows = mergeCourseRows(enrollments, []);
    expect(rows.map(row => row.kind)).toEqual(["enrollment", "enrollment"]);
    expect(rows.every(row => row.editHref === null)).toBe(true);
  });

  it("gives every enrollment of one editable course the Edit target and adds no created row", () => {
    const rows = mergeCourseRows([enrollment("e1", "c1"), enrollment("e2", "c1")], [authored("c1")]);
    expect(rows).toHaveLength(2);
    expect(rows.every(row => row.kind === "enrollment" && row.editHref === "/create/courses/c1/builder")).toBe(true);
  });

  it("encodes the course id in the Edit target", () => {
    const rows = mergeCourseRows([], [authored("a b/c")]);
    expect(rows[0].editHref).toBe("/create/courses/a%20b%2Fc/builder");
  });
});
