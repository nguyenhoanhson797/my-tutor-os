"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";

import { CourseCard } from "./CourseCard";
import { PathCard } from "./PathCard";
import type { ListingView } from "./types";

export interface RecentlyAddedProps {
  items: ListingView[];
  signedIn: boolean;
  enrolledByRelease: ReadonlyMap<string, string>;
  enrollingId: string | null;
  onEnroll: (listing: ListingView) => void;
}

/** Newest catalog listings (`sort=newest`), matching the "Recently Added" strip in mockup 03. */
export function RecentlyAdded({ items, ...cardProps }: RecentlyAddedProps) {
  const { t } = useTranslation();
  if (!items.length) return null;
  return (
    <section aria-labelledby="market-recent-heading" className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 id="market-recent-heading" className="text-lg font-heading text-foreground">
            {t("Recently added")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("Fresh courses from our creator community.")}
          </p>
        </div>
        <Link
          href="/discover?sort=newest"
          className="text-sm font-label text-brand-text hover:underline"
        >
          {t("View all")}
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {items.map(item =>
          item.kind === "path" ? (
            <PathCard key={item.id} listing={item} />
          ) : (
            <CourseCard
              key={item.id}
              listing={item}
              signedIn={cardProps.signedIn}
              enrolled={Boolean(item.release_id && cardProps.enrolledByRelease.has(item.release_id))}
              enrollmentId={item.release_id ? cardProps.enrolledByRelease.get(item.release_id) : undefined}
              enrolling={cardProps.enrollingId === item.id}
              onEnroll={cardProps.onEnroll}
            />
          ),
        )}
      </div>
    </section>
  );
}
