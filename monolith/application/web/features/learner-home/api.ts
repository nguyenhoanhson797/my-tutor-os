import { platformFetch } from "@/shared/api/platform";
import type { PageResult } from "@/shared/contracts/platform";
import type { AccessibleCourse } from "@/shared/contracts/access";

import type {
  CatalogRatingView,
  ConversationView,
  CourseReleaseView,
  EnrollmentSummaryView,
  GoalView,
  HomeConversationView,
  LearnerSearchView,
  LearningProfileView,
  LearningPlanView,
  LessonIndex,
  MasteryTopicView,
  NotificationView,
  PlanTodayItem,
  RecommendationView,
  StreakView,
} from "./types";

// The home mounts nine independent panels. Re-entering it a few seconds later
// used to refire all nine requests; the shared read-through cache
// (shared/api/reads.ts) keeps that navigation instant while still re-reading
// within the minute. Releases are immutable, so they are read once per session.
// The cache module is loaded lazily so enrollment-only routes (progress,
// planner) do not pay for it in their initial JS.
let readsModulePromise: Promise<typeof import("@/shared/api/reads")> | undefined;

function loadReadsModule() {
  readsModulePromise ??= import("@/shared/api/reads");
  return readsModulePromise;
}

async function cachedGet<T>(path: string, force = false): Promise<T> {
  const { cachedRead } = await loadReadsModule();
  return cachedRead<T>(path, { force });
}

/** Drop cached reads for one endpoint prefix, e.g. after marking notifications read. */
export async function invalidateLearnerCache(prefix: string) {
  const { invalidateCachedReads } = await loadReadsModule();
  invalidateCachedReads(prefix);
}

export const page = <T,>(path: string) => platformFetch<PageResult<T>>(path);

export const fetchStreak = (force = false) => cachedGet<StreakView>("/me/streak", force);
export const fetchTodayPlan = (force = false) =>
  cachedGet<PlanTodayItem[]>("/plans/today", force);
// Loaded lazily: the summary projection (and its plain-list seeding) shares the
// catalog surfaces' cached module without costing the enrollment-only routes
// their initial-JS budget.
export const fetchEnrollmentSummaries = async (limit = 100, force = false) =>
  (await import("@/shared/api/enrollments")).fetchEnrollmentSummaryList<EnrollmentSummaryView>(
    limit,
    force,
  );
export const fetchMasteryTopics = (force = false) =>
  cachedGet<MasteryTopicView[]>("/mastery/topics", force);
export const fetchGoals = (limit = 100, force = false) =>
  cachedGet<PageResult<GoalView>>(`/goals?limit=${encodeURIComponent(String(limit))}`, force);
export const fetchRecommendations = (force = false) =>
  cachedGet<RecommendationView[]>("/recommendations", force);
export const fetchAccessibleCourses = (limit = 100, force = false) =>
  cachedGet<PageResult<AccessibleCourse>>(
    `/courses/accessible?limit=${encodeURIComponent(String(limit))}`,
    force,
  );
export const fetchLearningProfile = (force = false) =>
  cachedGet<LearningProfileView>("/learning-profile", force);
export const fetchPlans = (limit = 100) =>
  platformFetch<PageResult<LearningPlanView>>(`/plans?limit=${encodeURIComponent(String(limit))}`);

export function createGoal(input: {
  title: string;
  enrollment_id: string;
  target_date: string;
  priority: number;
}) {
  return platformFetch<GoalView>("/goals", { method: "POST", body: input });
}

export function proposeSchedule(
  goalId: string,
  availability: { date: string; minutes: number }[] = [],
) {
  return platformFetch<LearningPlanView>(
    `/goals/${encodeURIComponent(goalId)}/proposals`,
    { method: "POST", body: { availability } },
  );
}
export const fetchNotifications = (limit = 50, force = false) =>
  cachedGet<PageResult<NotificationView>>(
    `/notifications?limit=${encodeURIComponent(String(limit))}`,
    force,
  );
export const fetchUnreadCount = (force = false) =>
  cachedGet<{ count: number }>("/notifications/unread-count", force);
export const fetchRelease = async (releaseId: string) => {
  const { cachedRead } = await loadReadsModule();
  return cachedRead<CourseReleaseView>(`/releases/${encodeURIComponent(releaseId)}`, {
    ttlMs: Infinity,
  });
};
/** Public catalog ratings, keyed back to a course by release id. */
export const fetchCatalogRatings = () =>
  cachedGet<{ items: CatalogRatingView[] }>("/catalog/listings?limit=100");
export const fetchAgentStatus = (
  force = false,
  pin?: { profile_id: string; model_id: string } | null,
) => {
  // A pinned conversation asks for the profile its run would use; without a pin the
  // request stays exactly `/agent/status`, as it always was.
  const query =
    pin?.profile_id && pin?.model_id
      ? `?profile_id=${encodeURIComponent(pin.profile_id)}&model_id=${encodeURIComponent(pin.model_id)}`
      : "";
  return cachedGet<{ available: boolean; reason: string | null; model: string | null }>(
    `/agent/status${query}`,
    force,
  );
};

// Thread reads and search are uncached: a thread is written by every turn, and
// a search should reflect what the learner typed.
export const fetchHomeConversations = () =>
  platformFetch<{ items: HomeConversationView[] }>("/agent/home/conversations?limit=20");
export const fetchConversation = (id: string) =>
  platformFetch<ConversationView>(`/agent/conversations/${encodeURIComponent(id)}`);
export const searchLearner = (q: string) =>
  platformFetch<LearnerSearchView>(`/search?q=${encodeURIComponent(q)}&limit=8`);

export type Settled<T> = { ok: true; value: T } | { ok: false };

export function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    value => ({ ok: true as const, value }),
    () => ({ ok: false as const }),
  );
}

/**
 * Map every lesson id of every enrolled release to the enrollment that opens
 * it. The lesson player route needs both ids; the summary only carries the
 * current lesson, so the release outline is the honest source for the rest.
 */
export function buildLessonIndex(
  enrollments: EnrollmentSummaryView[],
  releases: { releaseId: string; release: CourseReleaseView | null }[],
): LessonIndex {
  const byRelease = new Map<string, CourseReleaseView | null>();
  for (const item of releases) byRelease.set(item.releaseId, item.release);
  const index: LessonIndex = {};
  for (const enrollment of enrollments) {
    const release = byRelease.get(enrollment.release_id);
    if (!release) continue;
    for (const courseModule of release.modules ?? []) {
      for (const lesson of courseModule.lessons ?? []) {
        index[lesson.id] = {
          enrollmentId: enrollment.id,
          lessonTitle: lesson.title,
          courseId: enrollment.course_id,
          courseTitle: release.title,
          moduleTitle: courseModule.title,
        };
      }
    }
  }
  return index;
}

export function courseTitle(
  courses: AccessibleCourse[] | null | undefined,
  courseId: string,
): string | undefined {
  return courses?.find(course => course.id === courseId)?.title;
}

export function enrollmentForCourse(
  enrollments: EnrollmentSummaryView[] | null | undefined,
  courseId: string,
): EnrollmentSummaryView | undefined {
  return enrollments?.find(enrollment => enrollment.course_id === courseId);
}
