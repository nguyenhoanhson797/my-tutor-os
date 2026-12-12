import { getSession, platformFetch } from "@/shared/api/platform";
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
// used to refire all nine requests; this short read-through cache keeps that
// navigation instant while still re-reading within the minute.
const CACHE_TTL_MS = 30_000;
// Tests swap the fetch mock per case; a cache shared across mounts would leak
// one case's data into the next.
const CACHE_ENABLED = process.env.NODE_ENV !== "test";
type CacheEntry = { at: number; value: unknown };
const responseCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<unknown>>();

function cachedGet<T>(path: string, force = false): Promise<T> {
  if (!CACHE_ENABLED) return platformFetch<T>(path);
  const session = getSession();
  const key = `${session?.user?.id ?? "anonymous"}:${session?.tenant?.id ?? "none"}:${path}`;
  const hit = responseCache.get(key);
  if (!force && hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return Promise.resolve(hit.value as T);
  }
  const running = inFlight.get(key);
  if (!force && running) return running as Promise<T>;
  const request = platformFetch<T>(path).then(value => {
    responseCache.set(key, { at: Date.now(), value });
    return value;
  }).finally(() => {
    if (inFlight.get(key) === request) inFlight.delete(key);
  });
  inFlight.set(key, request);
  return request;
}

/** Drop cached reads for one endpoint prefix, e.g. after marking notifications read. */
export function invalidateLearnerCache(prefix: string) {
  for (const key of responseCache.keys()) {
    if (key.includes(prefix)) responseCache.delete(key);
  }
}

export const page = <T,>(path: string) => platformFetch<PageResult<T>>(path);

export const fetchStreak = (force = false) => cachedGet<StreakView>("/me/streak", force);
export const fetchTodayPlan = (force = false) =>
  cachedGet<PlanTodayItem[]>("/plans/today", force);
export const fetchEnrollmentSummaries = (limit = 100, force = false) =>
  cachedGet<PageResult<EnrollmentSummaryView>>(
    `/enrollments?summary=true&limit=${encodeURIComponent(String(limit))}`,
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
export const fetchRelease = (releaseId: string) =>
  cachedGet<CourseReleaseView>(`/releases/${encodeURIComponent(releaseId)}`);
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
