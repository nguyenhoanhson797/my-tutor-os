"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Button, Input } from "@/shared/ui/antd";
import { EmptyState, PageContainer, PageHeader, InlineAlert } from "@/shared/ui";
import { platformFetch } from "@/shared/api/platform";

import { CourseCard } from "./CourseCard";
import { CollectionStrip } from "./CollectionStrip";
import { PathCard } from "./PathCard";
import { QUERY_PARAM, type ListingKind } from "./filters";
import type { ListingView, PageResult } from "./types";
import { useCatalogEnrollments } from "./useCatalogEnrollments";

/** P6 Search results. The catalog's q filter is public, so no session is required. */
export function MarketSearch() {
  const { t } = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const query = (searchParams.get(QUERY_PARAM) ?? "").slice(0, 200).trim();
  // Search has no type picker of its own, but it honors `kind` when the URL carries one.
  const kindParam = searchParams.get("kind");
  const kind: ListingKind | null = kindParam === "course" || kindParam === "path" ? kindParam : null;
  const [items, setItems] = useState<ListingView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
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
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the effect owns this request; loading and error mirror it
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ limit: "24" });
    if (query) params.set(QUERY_PARAM, query);
    if (kind) params.set("kind", kind);
    void platformFetch<PageResult<ListingView>>(`/catalog/listings?${params.toString()}`)
      .then(result => {
        if (active) setItems(result.items);
      })
      .catch(cause => {
        if (active) {
          setItems([]);
          setError(cause instanceof Error ? cause.message : t("Search could not be completed."));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [query, kind, t]);

  const heading = useMemo(
    () => (query ? t("Results for “{{query}}”", { query }) : t("Search courses")),
    [query, t],
  );

  return (
    <PageContainer className="space-y-6">
      <header className="space-y-3">
        <PageHeader className="pb-0" title={t("Search results")} description={heading} />
        <Input.Search
          aria-label={t("Search courses")}
          placeholder={t("Search courses")}
          defaultValue={query}
          allowClear
          onSearch={value => {
            const next = value.trim();
            router.replace(next ? `/search?q=${encodeURIComponent(next)}` : "/search", { scroll: false });
          }}
        />
      </header>

      {error ? (
        <InlineAlert appearance="surface" tone="warning" role="alert" className="rounded-control border border-border bg-warning-surface p-3 text-sm text-warning-foreground">
          {error}
        </InlineAlert>
      ) : null}
      {enrollmentsError ? (
        <InlineAlert appearance="surface" tone="warning" role="alert" className="rounded-control border border-border bg-warning-surface p-3 text-sm text-warning-foreground">
          {enrollmentsError}{" "}
          <Button type="link" size="small" className="!px-1" onClick={retryEnrollments}>
            {t("Retry")}
          </Button>
        </InlineAlert>
      ) : null}
      {enrollError ? (
        <InlineAlert appearance="surface" tone="warning" role="alert" className="rounded-control border border-border bg-warning-surface p-3 text-sm text-warning-foreground">
          {enrollError}
        </InlineAlert>
      ) : null}

      {loading && !items.length ? <p role="status">{t("Loading courses…")}</p> : null}
      {!loading && !items.length ? (
        <EmptyState
          title={t("No courses match your search.")}
          action={
            <Link href="/discover" className="text-sm font-strong text-brand-text underline underline-offset-4 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {t("Back to Discover")}
            </Link>
          }
        />
      ) : null}
      {items.length ? (
        <section
          aria-label={t("Courses")}
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 market:grid-cols-4"
        >
          {items.map(item =>
            item.kind === "path" ? (
              <PathCard key={item.id} listing={item} />
            ) : (
              <CourseCard
                key={item.id}
                listing={item}
                signedIn={signedIn}
                enrolled={Boolean(item.release_id && enrolledByRelease.has(item.release_id))}
                enrollmentId={item.release_id ? enrolledByRelease.get(item.release_id) : undefined}
                enrolling={enrollingId === item.id}
                onEnroll={listing => void enroll(listing)}
              />
            ),
          )}
        </section>
      ) : null}

      <CollectionStrip headingId="search-collections-heading" />
    </PageContainer>
  );
}
