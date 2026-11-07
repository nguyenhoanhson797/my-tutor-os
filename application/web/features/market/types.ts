/** Public catalog shapes, matching `application/mytutoros/platform/catalog/service.py`. */

export type Level = "beginner" | "intermediate" | "advanced";
export type DurationBucket = "lt60" | "60to180" | "180to360" | "gt360";
export type SortOption = "popular" | "newest" | "rating";

export interface ListingCreator {
  id: string | null;
  display_name: string | null;
  avatar_url: string | null;
}

export interface ListingView {
  id: string;
  /** `course` or `path`; the catalog always sends it, though older callers may not. */
  kind?: "course" | "path";
  title: string;
  description: string;
  category: string;
  language: string;
  topic: string | null;
  level: Level | null;
  duration_minutes: number | null;
  cover_url: string | null;
  rating_avg: number | null;
  rating_count: number;
  price: "free";
  /**
   * For a course listing this is the module count. A path listing reuses it as
   * its course count, and `lesson_count`/`assessment_count` as the totals across
   * every course in the path (see `paths/service._sync_listing`).
   */
  module_count: number;
  lesson_count: number;
  assessment_count: number;
  creator: ListingCreator | null;
  state: string;
  commerce_available: false;
  /** Present for signed-in callers only. */
  release_id?: string;
  /** Present for signed-in callers only, and only for a path listing. */
  path_id?: string;
  creator_id?: string;
}

export interface ReviewView {
  id: string;
  rating: number;
  text: string;
  verified_use: boolean;
  created_at: string;
}

export interface PageResult<T> {
  items: T[];
  next_cursor: string | null;
}

/** Anonymous detail answers with the listing only; a signed-in reader also gets the learner release. */
export interface ListingDetail {
  listing: ListingView;
  release?: LearnerRelease;
  asset_refs?: { id: string; url: string; mime_type: string; size_bytes: number; expires_at: string | null }[];
}

/** One step of a public path (`paths/service._item_view`). */
export interface PathItemView {
  position: number;
  /** True when the viewer cannot read this step's course; nothing else is sent. */
  hidden: boolean;
  note?: string | null;
  course?: {
    title: string;
    description: string;
    duration_minutes: number;
    lesson_count: number;
    assessment_count: number;
    listing_id: string | null;
  };
  /** Only present for a viewer who can manage the path. */
  release_id?: string;
}

/** The public path projection attached to a path listing detail (`paths/service._detail`). */
export interface PathDetail {
  id: string;
  title: string;
  description: string;
  topic: string | null;
  level: Level | null;
  visibility: string;
  revision: number;
  item_count: number;
  creator: { id: string; display_name: string } | null;
  created_at: string;
  updated_at: string;
  cover_asset_id: string | null;
  items: PathItemView[];
  hidden_item_count: number;
  viewer_can_edit: boolean;
  owner_id?: string;
}

/** Detail answer for a path listing: the marketplace card plus the ordered path. */
export interface PathListingDetail {
  listing: ListingView;
  path?: PathDetail;
}

/** Path summary inside `GET /paths/following` (`paths/service._summary`). */
export interface PathSummary {
  id: string;
  title: string;
  description: string;
  topic: string | null;
  level: Level | null;
  visibility: string;
  revision: number;
  item_count: number;
  creator: { id: string; display_name: string } | null;
  created_at: string;
  updated_at: string;
}

/** Derived follow progress (`paths/service._progress`). */
export interface PathProgress {
  courses_done: number;
  courses_total: number;
  percent: number;
}

export interface LearnerRelease {
  id: string;
  course_id: string;
  title: string;
  description: string;
  release_number: number;
  modules: {
    id: string;
    title: string;
    position: number;
    lessons: { id: string; title: string; position: number; blocks: unknown[] }[];
  }[];
}

export interface EnrollmentSummary {
  id: string;
  course_id: string;
  release_id: string;
  status: string;
}
