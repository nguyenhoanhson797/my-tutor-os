import type { AccessibleCourse } from "@/features/platform/explore/access";

import { enrollmentForCourse } from "./api";
import type {
  CourseReleaseView,
  EnrollmentSummaryView,
  LessonIndex,
  PlanTodayItem,
  RecommendationView,
} from "./types";

/**
 * View models for the learner dashboard. The page keeps fetching and state in
 * the hooks; these pure builders turn API records into the shapes the mockup
 * renders, so presentation never re-derives IDs or falls back inconsistently.
 */

export interface TodayRowModel {
  key: string;
  title: string;
  /** "Course · Module" context; omitted when the release outline is unknown. */
  context: string | null;
  /** Plans carry a duration; a suggested next lesson has no estimate. */
  minutes: number | null;
  kind: "lesson" | "review";
  href: string;
}

export function buildTodayRows(
  items: PlanTodayItem[],
  lessonIndex: LessonIndex,
): TodayRowModel[] {
  return items.map((item, index) => {
    const link = lessonIndex[item.lesson_id];
    return {
      key: `${item.plan_id}-${item.lesson_id}-${index}`,
      title: item.title,
      context: link
        ? [link.courseTitle, link.moduleTitle].filter(Boolean).join(" · ")
        : null,
      minutes: item.minutes,
      kind: item.kind,
      href: link
        ? `/learn/courses/${encodeURIComponent(link.enrollmentId)}/lessons/${encodeURIComponent(item.lesson_id)}`
        : "/learn/planner",
    };
  });
}

/**
 * When the learner has no scheduled plan, the "today" panel still has honest
 * work to offer: the next unfinished lesson of each active enrollment, in
 * release order. It is presented as a suggestion, never as a scheduled item.
 */
export function buildSuggestedRows(
  enrollments: EnrollmentSummaryView[],
  releases: { releaseId: string; release: CourseReleaseView | null }[],
): TodayRowModel[] {
  const byRelease = new Map<string, CourseReleaseView | null>();
  for (const item of releases) byRelease.set(item.releaseId, item.release);
  // Three slots go to the courses with the most to work through, so a
  // single-lesson course cannot spend one of them.
  const ordered = [...enrollments].sort(
    (a, b) => (b.counts?.lessons ?? 0) - (a.counts?.lessons ?? 0),
  );
  const rows: TodayRowModel[] = [];
  for (const enrollment of ordered) {
    if (rows.length >= 3) break;
    if (enrollment.status === "completed") continue;
    const release = byRelease.get(enrollment.release_id);
    if (!release) continue;
    const completed = new Set(enrollment.completed_lesson_ids ?? []);
    for (const courseModule of release.modules ?? []) {
      const lesson = (courseModule.lessons ?? []).find(item => !completed.has(item.id));
      if (!lesson) continue;
      rows.push({
        key: `suggested-${enrollment.id}-${lesson.id}`,
        title: lesson.title,
        context: [release.title, courseModule.title].filter(Boolean).join(" · "),
        minutes: null,
        kind: "lesson",
        href: `/learn/courses/${encodeURIComponent(enrollment.id)}/lessons/${encodeURIComponent(lesson.id)}`,
      });
      break;
    }
  }
  return rows;
}

export interface ContinueModel {
  enrollment: EnrollmentSummaryView;
  title: string;
  moduleTitle: string | null;
  lessonTitle: string | null;
  percent: number;
  completed: boolean;
  lessonHref: string | null;
  courseHref: string;
}

/**
 * One course to resume: the most recent active enrollment, else a completed
 * one so the panel still has an honest state. `courses` supplies the title; the
 * enrollment summary has no course title of its own.
 */
export function buildContinueModel(
  enrollments: EnrollmentSummaryView[],
  courses: AccessibleCourse[] | null,
): ContinueModel | null {
  const current =
    enrollments.find(item => item.status !== "completed" && item.current_lesson_id) ??
    enrollments.find(item => item.status !== "completed");
  const completed = current ? undefined : enrollments.find(item => item.status === "completed");
  const enrollment = current ?? completed;
  if (!enrollment) return null;
  const completedNow = !current && !!completed;
  return {
    enrollment,
    title: courses?.find(course => course.id === enrollment.course_id)?.title ?? "",
    moduleTitle: enrollment.module_title,
    lessonTitle: current?.current_lesson_title ?? null,
    percent: Math.round(enrollment.percent),
    completed: completedNow,
    lessonHref:
      !completedNow && enrollment.current_lesson_id
        ? `/learn/courses/${encodeURIComponent(enrollment.id)}/lessons/${encodeURIComponent(enrollment.current_lesson_id)}`
        : null,
    courseHref: `/learn/courses/${encodeURIComponent(enrollment.id)}`,
  };
}

export interface RecommendationCardModel {
  key: string;
  kind: RecommendationView["kind"];
  title: string;
  reason: string;
  /** "Course · Module" for a lesson, so the card keeps the mockup's meta row. */
  context: string | null;
  href: string;
  course: AccessibleCourse | null;
  seed: string;
}

export function buildRecommendationCards(
  items: RecommendationView[],
  courses: AccessibleCourse[] | null,
  enrollments: EnrollmentSummaryView[] | null,
  lessonIndex: LessonIndex,
): RecommendationCardModel[] {
  const seen = new Set<string>();
  const cards: RecommendationCardModel[] = [];
  for (const [index, item] of items.entries()) {
    const link = item.kind === "course" ? undefined : lessonIndex[item.ref];
    const course =
      item.kind === "course"
        ? (courses?.find(row => row.id === item.ref) ?? null)
        : (courses?.find(row => row.id === link?.courseId) ?? null);
    const enrollment =
      item.kind === "course" ? enrollmentForCourse(enrollments, item.ref) : undefined;
    const href =
      item.kind === "course"
        ? enrollment
          ? `/learn/courses/${encodeURIComponent(enrollment.id)}`
          : "/discover"
        : link
          ? `/learn/courses/${encodeURIComponent(link.enrollmentId)}/lessons/${encodeURIComponent(item.ref)}`
          : "/learn/planner";
    // The mockup recommends courses, not one card per lesson: when several
    // recommendations point into the same course, keep the first.
    const dedupeKey = course?.id ?? item.ref;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    cards.push({
      key: `${item.kind}-${item.ref}-${index}`,
      kind: item.kind,
      title: course?.title ?? (link?.lessonTitle ?? ""),
      reason: item.reason,
      context: link
        ? [link.lessonTitle, link.moduleTitle].filter(Boolean).join(" · ")
        : null,
      href,
      course,
      seed: course?.id ?? item.ref,
    });
  }
  // The deck has four slots; a course with a one-module outline should not
  // take one from a fuller course. Stable sort keeps the API's order within a
  // size band.
  cards.sort((a, b) => (b.course?.module_count ?? 0) - (a.course?.module_count ?? 0));
  return cards.slice(0, 4);
}
