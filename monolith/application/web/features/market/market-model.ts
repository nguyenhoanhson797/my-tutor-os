import type { FeaturedEntryView, ListingView } from "./types";

/**
 * Pure builders for the marketplace page. They aggregate only the listings the
 * catalog actually returned; there is no facets endpoint yet, so every count is
 * labelled as the current result set rather than a catalog-wide total.
 */

export function formatCount(value: number): string {
  return new Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatDuration(minutes: number | null): string | null {
  if (minutes === null || minutes <= 0) return null;
  if (minutes < 120) return `${minutes} min`;
  const hours = minutes / 60;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
}

export function levelLabel(level: ListingView["level"]): string | null {
  if (level === "beginner") return "Beginner";
  if (level === "intermediate") return "Intermediate";
  if (level === "advanced") return "Advanced";
  return null;
}

export interface FeaturedModel {
  listing: ListingView;
  /** Eyebrow above the title. */
  eyebrow: string;
}

/**
 * Up to three featured listings: the best-reviewed courses first (rating count
 * then average), because the hero has room for a carousel and no editorial
 * feed exists. Paths stay out so the hero always has an enrollable course.
 *
 * This is the fallback when `GET /catalog/featured` returns nothing: the hero
 * still shows something real rather than an empty slot.
 */
export function buildFeatured(items: ListingView[], limit = 3): FeaturedModel[] {
  return items
    .filter(item => (item.kind ?? "course") === "course")
    .slice()
    .sort((left, right) => {
      if (right.rating_count !== left.rating_count) return right.rating_count - left.rating_count;
      return (right.rating_avg ?? 0) - (left.rating_avg ?? 0);
    })
    .slice(0, limit)
    .map(listing => ({ listing, eyebrow: "Featured course" }));
}

/**
 * The hero from the operator's curation (`GET /catalog/featured`), in the
 * operator's order. Paths stay out of the hero for the same reason as the
 * fallback: the primary action is "Start learning", which enrolls a course.
 * An empty answer returns [] so the caller can fall back to buildFeatured.
 */
export function featuredFromEndpoint(
  items: FeaturedEntryView[],
  limit = 3,
): FeaturedModel[] {
  return items
    .filter(entry => (entry.listing.kind ?? "course") === "course")
    .slice(0, limit)
    .map(entry => ({ listing: entry.listing, eyebrow: "Featured course" }));
}

export interface TopicCollection {
  topic: string;
  count: number;
  href: string;
}

export function buildTopicCollections(items: ListingView[], limit = 5): TopicCollection[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const topic = item.topic?.trim();
    if (!topic) continue;
    counts.set(topic, (counts.get(topic) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, limit)
    .map(([topic, count]) => ({
      topic,
      count,
      href: `/discover?topic%5B%5D=${encodeURIComponent(topic)}`,
    }));
}

export interface CreatorSummary {
  id: string | null;
  name: string;
  avatarUrl: string | null;
  count: number;
  href: string | null;
}

export function buildTopCreators(items: ListingView[], limit = 5): CreatorSummary[] {
  const byCreator = new Map<string, CreatorSummary>();
  for (const item of items) {
    const name = item.creator?.display_name?.trim();
    if (!name) continue;
    const key = item.creator?.id ?? name;
    const existing = byCreator.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      byCreator.set(key, {
        id: item.creator?.id ?? null,
        name,
        avatarUrl: item.creator?.avatar_url ?? null,
        count: 1,
        href: item.creator?.id ? `/creators/${encodeURIComponent(item.creator.id)}` : null,
      });
    }
  }
  return [...byCreator.values()]
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name))
    .slice(0, limit);
}
