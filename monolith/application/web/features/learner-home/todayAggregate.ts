import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import type { PageResult } from "@/shared/contracts/platform";
import type { AccessibleCourse } from "@/shared/contracts/access";

import type {
  CatalogRatingView,
  CourseReleaseView,
  EnrollmentSummaryView,
  GoalView,
  LearningProfileView,
  MasteryTopicView,
  PlanTodayItem,
  RecommendationView,
  StreakView,
} from "./types";

/**
 * GET /me/today — the Today aggregate (item 472 slice 1).
 *
 * Exact backend contract this client is built against; every field mirrors
 * the response of the standalone read it replaces, with the same limits the
 * dashboard uses today (enrollments/goals/courses at limit 100, ratings at
 * limit 100):
 *
 * - `streak`: GET /me/streak
 * - `plan`: GET /plans/today
 * - `enrollments`: GET /enrollments?summary=true&limit=100
 * - `mastery`: GET /mastery/topics
 * - `goals`: GET /goals?limit=100
 * - `recommendations`: GET /recommendations
 * - `courses`: GET /courses/accessible?limit=100
 * - `profile`: GET /learning-profile
 * - `ratings`: GET /catalog/listings?limit=100
 * - `releases`: every distinct enrollment `release_id` resolved through
 *   GET /releases/{id}, keyed by release id; a release that fails to resolve
 *   is simply absent, exactly as the per-release reads behave today.
 *
 * Every key is always present. A panel whose read fails server-side is
 * `null` (never a 500 for the whole page), so the dashboard keeps today's
 * per-panel loading/error semantics: null panels render their error state,
 * `courses`/`profile`/`ratings` degrade to empty as their standalone
 * failures do today. Agent status is deliberately not part of the
 * aggregate — it depends on the conversation's pinned model and carries
 * client-side pending-retry logic.
 *
 * The route is live on main (PR #516, merge c5343a41; per-panel null on
 * domain failure, always 200, releases batch-resolved and keyed by id).
 * Against an older server it answers 404, and on any aggregate error or a
 * body that is not this contract the dashboard falls back to the
 * individual reads, unchanged; today's expected dashboard count is
 * therefore 2: the aggregate plus the pin-dependent /agent/status read.
 */
export interface TodayAggregateView {
  streak: StreakView | null;
  plan: PlanTodayItem[] | null;
  enrollments: PageResult<EnrollmentSummaryView> | null;
  mastery: MasteryTopicView[] | null;
  goals: PageResult<GoalView> | null;
  recommendations: RecommendationView[] | null;
  courses: PageResult<AccessibleCourse> | null;
  profile: LearningProfileView | null;
  ratings: { items: CatalogRatingView[] } | null;
  releases: Record<string, CourseReleaseView>;
}

const AGGREGATE_KEYS = [
  "streak",
  "plan",
  "enrollments",
  "mastery",
  "goals",
  "recommendations",
  "courses",
  "profile",
  "ratings",
  "releases",
] as const;

/**
 * The wire shape is the contract: an answer missing any aggregate key is not
 * an aggregate (an older backend, a proxy error page parsed as JSON, a mock
 * echoing a page envelope), and the caller falls back to the individual
 * reads instead of painting empty panels from a mis-shaped body.
 */
export function isTodayAggregateView(value: unknown): value is TodayAggregateView {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return AGGREGATE_KEYS.every(key => key in record);
}

export class TodayAggregateUnavailable extends Error {
  constructor() {
    super("The Today aggregate is not available on this server.");
    this.name = "TodayAggregateUnavailable";
  }
}

// Once a server has answered "no such route" (404) or a non-aggregate body,
// every later mount would otherwise pay that wasted request again before
// falling back. Remember it for the page load, as the learner reads cache
// their answers; tests disable it so each case drives its own answer.
const CACHE_ENABLED = process.env.NODE_ENV !== "test";
let aggregateUnavailable = false;

/** Test seam: forget a remembered unavailable answer. */
export function resetTodayAggregateAvailability() {
  aggregateUnavailable = false;
}

/**
 * Read the whole dashboard in one request. Throws (without marking the
 * aggregate unavailable) on any failure other than a 404 or a non-aggregate
 * body; the caller settles either way and falls back to the individual
 * reads, which keep their per-panel error isolation on a sick backend.
 */
export async function fetchTodayAggregate(): Promise<TodayAggregateView> {
  if (CACHE_ENABLED && aggregateUnavailable) throw new TodayAggregateUnavailable();
  let value: unknown;
  try {
    value = await platformFetch<unknown>("/me/today");
  } catch (cause) {
    if (CACHE_ENABLED && cause instanceof PlatformApiError && cause.status === 404) {
      aggregateUnavailable = true;
    }
    throw cause;
  }
  if (!isTodayAggregateView(value)) {
    if (CACHE_ENABLED) aggregateUnavailable = true;
    throw new TodayAggregateUnavailable();
  }
  return value;
}
