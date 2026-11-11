/** Public catalog shapes, matching `application/mytutoros/platform/catalog/service.py`. */

import type {
  CatalogLevel,
  CatalogListingCreator,
  CatalogListingView,
} from "@/shared/contracts/catalog";

export type Level = CatalogLevel;
export type DurationBucket = "lt60" | "60to180" | "180to360" | "gt360";
export type SortOption = "popular" | "newest" | "rating";

export type ListingCreator = CatalogListingCreator;
export type ListingView = CatalogListingView;

export interface ReviewView {
  id: string;
  rating: number;
  text: string;
  verified_use: boolean;
  created_at: string;
}

export type { PageResult } from "@/shared/contracts/platform";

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
