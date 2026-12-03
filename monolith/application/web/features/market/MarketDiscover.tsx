"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { SlidersHorizontal } from "lucide-react";

import { platformFetch } from "@/shared/api/platform";
import { Button, Drawer, EmptyState, InlineAlert, NativeSelect } from "@/shared/ui";

import { CourseGrid } from "./CourseGrid";
import { CollectionStrip } from "./CollectionStrip";
import { FeaturedCarousel } from "./FeaturedCarousel";
import { FilterSidebar } from "./FilterSidebar";
import { MarketRail } from "./MarketRail";
import { RecentlyAdded } from "./RecentlyAdded";
import {
  COURSE_PAGE_SIZE,
  SORT_OPTIONS,
  filtersHref,
  filtersToSearchParams,
  hasActiveFilters,
  listingsPath,
  newestPath,
  parseFilters,
  topicsInListings,
  type MarketFilters,
} from "./filters";
import { buildFeatured, featuredFromEndpoint, type FeaturedModel } from "./market-model";
import type { FeaturedResult, ListingView, PageResult, SortOption } from "./types";
import { useCatalogEnrollments } from "./useCatalogEnrollments";

const SORT_LABELS: Record<SortOption, string> = {
  popular: "Most popular",
  newest: "Newest",
  rating: "Highest rated",
};

/**
 * Public Discover home (mockup 03): featured hero, filter rail, four-up course
 * grid, catalog highlights and recently added. The catalog is
 * anonymous-readable; enrollments load only for a signed-in visitor, and an
 * anonymous Enroll leads to sign-up.
 */
export function MarketDiscover() {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const filters = useMemo(() => parseFilters(searchParams), [searchParams]);
  const queryKey = filtersToSearchParams(filters).toString();
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [items, setItems] = useState<ListingView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [topics, setTopics] = useState<string[]>([]);
  const [recently, setRecently] = useState<ListingView[]>([]);
  const [featured, setFeatured] = useState<FeaturedModel[]>([]);
  const {
    signedIn,
    enrolledByRelease,
    enrollingId,
    error: enrollError,
    enrollmentsError,
    retryEnrollments,
    enroll,
  } = useCatalogEnrollments();

  useEffect(() => {
    let active = true;
    void platformFetch<PageResult<ListingView>>(newestPath(4))
      .then(result => {
        if (active) setRecently(result.items);
      })
      .catch(() => {
        if (active) setRecently([]);
      });
    return () => {
      active = false;
    };
  }, []);

  // The hero is the operator's curation (`GET /catalog/featured`). A failed or
  // empty answer leaves the hero to buildFeatured below, so Discover never loses
  // its top course when curation is missing or the request fails.
  useEffect(() => {
    let active = true;
    void platformFetch<FeaturedResult>("/catalog/featured?limit=6")
      .then(result => {
        if (active) setFeatured(featuredFromEndpoint(result.items));
      })
      .catch(() => {
        if (active) setFeatured([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const load = useCallback(
    async (activeFilters: MarketFilters) => {
      setLoading(true);
      setError("");
      try {
        // Mockup 03 shows "Most popular" as the initial order. The URL only carries
        // a sort after the visitor changes it, so the default stays implicit.
        const requestFilters: MarketFilters = activeFilters.sort
          ? activeFilters
          : { ...activeFilters, sort: "popular" };
        const result = await platformFetch<PageResult<ListingView>>(listingsPath(requestFilters));
        setItems(result.items);
        if (activeFilters.topics.length === 0) setTopics(topicsInListings(result.items));
      } catch (cause) {
        setItems([]);
        setError(cause instanceof Error ? cause.message : t("Courses could not be loaded."));
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the catalog request is the external system this state mirrors
    void load(parseFilters(new URLSearchParams(queryKey)));
  }, [load, queryKey]);

  const applyFilters = useCallback(
    (patch: Partial<MarketFilters>) => {
      router.replace(filtersHref({ ...filters, ...patch }), { scroll: false });
    },
    [filters, router],
  );

  const resetFilters = useCallback(() => {
    router.replace(pathname || "/discover", { scroll: false });
  }, [pathname, router]);

  // The catalog filters by `kind`; enforce the visitor's Type choice on the page too,
  // so a listing outside the requested kind never renders against the chosen filter.
  // Listings without a kind are courses.
  const visibleItems = useMemo(
    () => (filters.kind ? items.filter(item => (item.kind ?? "course") === filters.kind) : items),
    [items, filters.kind],
  );

  const capped = !loading && visibleItems.length >= COURSE_PAGE_SIZE;
  const activeFilters = hasActiveFilters(filters);
  // An empty catalog with nothing filtered: one page-level empty state replaces the
  // filter panel, the sort and the grid, so no control leads nowhere.
  const emptyCatalog = !loading && !error && items.length === 0 && !activeFilters;
  // Real operator curation when it exists; otherwise the top-reviewed courses
  // from the page's own results (the old hero), so the slot is never empty.
  const hero = featured.length ? featured : buildFeatured(visibleItems);

  return (
    <div className="mx-auto w-full max-w-content-max space-y-7">
      <FeaturedCarousel
        featured={hero}
        signedIn={signedIn}
        enrolledByRelease={enrolledByRelease}
        enrollingId={enrollingId}
        onEnroll={listing => void enroll(listing)}
      />

      <div
        className={
          emptyCatalog ? "space-y-6" : "grid gap-6 lg:grid-cols-market market:grid-cols-market-wide"
        }
      >
        {emptyCatalog ? null : (
          <FilterSidebar
            filters={filters}
            topics={topics}
            onChange={applyFilters}
            onReset={resetFilters}
            className="hidden lg:block"
          />
        )}

        <section aria-labelledby="market-explore-heading" className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1
                id="market-explore-heading"
                className="text-2xl font-heading tracking-tight text-foreground"
              >
                {t("Explore courses")}
              </h1>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {t("Discover high-quality courses from creators across MyTutorOS.")}
              </p>
            </div>
            {emptyCatalog ? null : (
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  className="lg:hidden"
                  icon={<SlidersHorizontal size={16} aria-hidden="true" />}
                  onClick={() => setFiltersOpen(true)}
                >
                  {t("Filters")}
                </Button>
                <NativeSelect<SortOption>
                  aria-label={t("Sort courses")}
                  value={filters.sort ?? "popular"}
                  onChange={value => applyFilters({ sort: value })}
                  options={SORT_OPTIONS.map(value => ({ value, label: t(SORT_LABELS[value]) }))}
                  className="min-w-course"
                />
              </div>
            )}
          </div>

          {error ? (
            <InlineAlert appearance="surface" tone="warning" role="alert"
              className="rounded-control border border-border bg-warning-surface p-3 text-sm text-warning-foreground"
            >
              {error}{" "}
              <Button type="link" size="sm" className="!px-1" onClick={() => void load(filters)}>
                {t("Retry")}
              </Button>
            </InlineAlert>
          ) : null}
          {enrollmentsError ? (
            <InlineAlert appearance="surface" tone="warning" role="alert"
              className="rounded-control border border-border bg-warning-surface p-3 text-sm text-warning-foreground"
            >
              {enrollmentsError}{" "}
              <Button type="link" size="sm" className="!px-1" onClick={retryEnrollments}>
                {t("Retry")}
              </Button>
            </InlineAlert>
          ) : null}
          {enrollError ? (
            <InlineAlert appearance="surface" tone="warning" role="alert"
              className="rounded-control border border-border bg-warning-surface p-3 text-sm text-warning-foreground"
            >
              {enrollError}
            </InlineAlert>
          ) : null}

          {emptyCatalog ? (
            <EmptyState
              title={t("No courses are available yet.")}
              description={t("Courses appear here once a creator publishes one.")}
            />
          ) : error && items.length === 0 ? null : (
            <CourseGrid
              items={visibleItems}
              signedIn={signedIn}
              enrolledByRelease={enrolledByRelease}
              enrollingId={enrollingId}
              onEnroll={listing => void enroll(listing)}
              onReset={activeFilters ? resetFilters : undefined}
              loading={loading && items.length === 0}
            />
          )}

          {capped ? (
            <p className="text-sm text-muted-foreground">
              {t("Showing the first {{count}} courses. Refine filters to narrow the list.", {
                count: COURSE_PAGE_SIZE,
              })}
            </p>
          ) : null}
        </section>

        <div className="hidden market:block">
          <MarketRail items={visibleItems} />
        </div>
      </div>

      <RecentlyAdded
        items={recently}
        signedIn={signedIn}
        enrolledByRelease={enrolledByRelease}
        enrollingId={enrollingId}
        onEnroll={listing => void enroll(listing)}
      />

      <CollectionStrip headingId="market-collections-heading" />

      <Drawer
        placement="start"
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title={t("Filters")}
      >
        <FilterSidebar
          filters={filters}
          topics={topics}
          onChange={patch => {
            applyFilters(patch);
            setFiltersOpen(false);
          }}
          onReset={() => {
            resetFilters();
            setFiltersOpen(false);
          }}
        />
      </Drawer>
    </div>
  );
}
