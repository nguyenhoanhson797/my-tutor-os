import type { DurationBucket, Level, ListingView, SortOption } from "./types";

/** Query names the catalog router accepts (see `catalog/router.py`). */
export const TOPIC_PARAM = "topic[]";
export const LEVEL_PARAM = "level[]";
export const DURATION_PARAM = "duration";
export const MIN_RATING_PARAM = "min_rating";
export const SORT_PARAM = "sort";
export const QUERY_PARAM = "q";
export const KIND_PARAM = "kind";

export const LEVELS: readonly Level[] = ["beginner", "intermediate", "advanced"];
export const DURATION_BUCKETS: readonly DurationBucket[] = ["lt60", "60to180", "180to360", "gt360"];
export const SORT_OPTIONS: readonly SortOption[] = ["popular", "newest", "rating"];
/** The catalog accepts any 0-5 value; the marketplace only offers one threshold. */
export const MIN_RATING_THRESHOLD = 4.5;

export type ListingKind = "course" | "path";

export interface MarketFilters {
  query: string;
  topics: string[];
  levels: Level[];
  duration: DurationBucket | null;
  minRating: number | null;
  sort: SortOption | null;
  /** `course` or `path` when the Type filter is set; null shows every kind. */
  kind: ListingKind | null;
}

export const EMPTY_FILTERS: MarketFilters = {
  query: "",
  topics: [],
  levels: [],
  duration: null,
  minRating: null,
  sort: null,
  kind: null,
};

function level(value: string): Level | null {
  return (LEVELS as readonly string[]).includes(value) ? (value as Level) : null;
}

function duration(value: string): DurationBucket | null {
  return (DURATION_BUCKETS as readonly string[]).includes(value) ? (value as DurationBucket) : null;
}

function sort(value: string): SortOption | null {
  return (SORT_OPTIONS as readonly string[]).includes(value) ? (value as SortOption) : null;
}

function kind(value: string): ListingKind | null {
  return value === "course" || value === "path" ? value : null;
}

function rating(value: string | null): number | null {
  if (value === null || value.trim() === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 5) return null;
  return parsed;
}

/** Reads the filter state from a URL. Unknown values are dropped, never sent to the API. */
export function parseFilters(params: URLSearchParams): MarketFilters {
  const levels = params
    .getAll(LEVEL_PARAM)
    .map(level)
    .filter((value): value is Level => value !== null);
  const uniqueLevels = levels.filter((value, index) => levels.indexOf(value) === index);
  const topics = params
    .getAll(TOPIC_PARAM)
    .map(value => value.trim())
    .filter((value, index, all) => value.length > 0 && value.length <= 80 && all.indexOf(value) === index);
  return {
    query: (params.get(QUERY_PARAM) ?? "").slice(0, 200),
    topics,
    levels: uniqueLevels,
    duration: duration(params.get(DURATION_PARAM) ?? ""),
    minRating: rating(params.get(MIN_RATING_PARAM)),
    sort: sort(params.get(SORT_PARAM) ?? ""),
    kind: kind(params.get(KIND_PARAM) ?? ""),
  };
}

/** Builds the query string in a stable order, so the URL does not churn with input order. */
export function filtersToSearchParams(filters: MarketFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.kind) params.set(KIND_PARAM, filters.kind);
  if (filters.query.trim()) params.set(QUERY_PARAM, filters.query.trim());
  for (const topic of filters.topics) params.append(TOPIC_PARAM, topic);
  for (const value of filters.levels) params.append(LEVEL_PARAM, value);
  if (filters.duration) params.set(DURATION_PARAM, filters.duration);
  if (filters.minRating !== null) params.set(MIN_RATING_PARAM, String(filters.minRating));
  if (filters.sort) params.set(SORT_PARAM, filters.sort);
  return params;
}

/** `/discover` with the filters as a query string, or plain `/discover` when empty. */
export function filtersHref(filters: MarketFilters): string {
  const query = filtersToSearchParams(filters).toString();
  return query ? `/discover?${query}` : "/discover";
}

export function hasActiveFilters(filters: MarketFilters): boolean {
  return (
    filters.topics.length > 0 ||
    filters.levels.length > 0 ||
    filters.duration !== null ||
    filters.minRating !== null ||
    filters.sort !== null ||
    filters.kind !== null ||
    filters.query.trim().length > 0
  );
}

/**
 * The catalog's public listing route always answers `next_cursor: null`
 * (catalog/service.py), whatever the sort. Discover therefore shows one page
 * and says so instead of rendering a dead "Load more" control.
 */
export const COURSE_PAGE_SIZE = 24;

/** The single catalog page request for a filter state. */
export function listingsPath(
  filters: MarketFilters,
  options: { limit?: number } = {},
): string {
  const params = filtersToSearchParams(filters);
  params.set("limit", String(options.limit ?? COURSE_PAGE_SIZE));
  return `/catalog/listings?${params.toString()}`;
}

export function newestPath(limit = 4): string {
  return `/catalog/listings?sort=newest&limit=${limit}`;
}

/** Distinct topics present in loaded listings. The catalog has no facets endpoint yet. */
export function topicsInListings(items: readonly ListingView[]): string[] {
  const topics: string[] = [];
  for (const item of items) {
    const topic = item.topic?.trim();
    if (topic && !topics.includes(topic)) topics.push(topic);
  }
  return topics.sort((left, right) => left.localeCompare(right));
}
