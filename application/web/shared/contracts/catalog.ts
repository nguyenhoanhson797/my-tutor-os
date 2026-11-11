/**
 * One catalog listing shape shared by the marketplace, studio and path
 * surfaces. The backend has a single listing projection; keeping one type
 * here stops the market and studio copies from drifting.
 */

export type CatalogLevel = "beginner" | "intermediate" | "advanced";

export interface CatalogListingCreator {
  id: string | null;
  display_name: string | null;
  avatar_url: string | null;
}

export interface CatalogListingView {
  id: string;
  /** `course` or `path`; the catalog always sends it, though older callers may not. */
  kind?: "course" | "path";
  title: string;
  description: string;
  category: string;
  language: string;
  topic: string | null;
  level: CatalogLevel | null;
  duration_minutes: number | null;
  cover_url: string | null;
  rating_avg: number | null;
  rating_count: number;
  price: "free";
  /**
   * For a course listing this is the module count. A path listing reuses it as
   * its course count, and `lesson_count`/`assessment_count` as the totals across
   * every course in the path.
   */
  module_count: number;
  lesson_count: number;
  assessment_count: number;
  creator: CatalogListingCreator | null;
  state: string;
  commerce_available: boolean;
  /** Present for signed-in callers only. */
  release_id?: string;
  /** Present for signed-in callers only, and only for a path listing. */
  path_id?: string;
  creator_id?: string;
}
