"use client";

import { Button } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/shared/ui";

import { CourseCard } from "./CourseCard";
import { PathCard } from "./PathCard";
import type { ListingView } from "./types";

/**
 * Columns follow the room the page leaves, not a fixed count per breakpoint. A
 * card is never narrower than 18 rem (288 px), so the sidebar and the rail
 * decide how many fit: 390 px is one full-width card, 1440 px with the filters
 * and the rail is two roughly 400 px cards, and a page with no rail gets three.
 * Four narrow cards read as thumbnails, which is what this grid replaces.
 */
export const COURSE_GRID_COLUMNS = "grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))]";

export interface CourseGridProps {
  items: ListingView[];
  signedIn: boolean;
  enrolledByRelease: ReadonlyMap<string, string>;
  enrollingId: string | null;
  onEnroll: (listing: ListingView) => void;
  onReset?: () => void;
  loading?: boolean;
}

export function CourseGrid({ items, signedIn, enrolledByRelease, enrollingId, onEnroll, onReset, loading = false }: CourseGridProps) {
  const { t } = useTranslation();
  if (!items.length) {
    if (loading) {
      return <p role="status">{t("Loading courses…")}</p>;
    }
    return (
      <EmptyState
        title={t("No courses match these filters.")}
        action={onReset ? <Button onClick={onReset}>{t("Reset filters")}</Button> : undefined}
      />
    );
  }
  return (
    <section aria-label={t("Courses")} className={`grid gap-4 ${COURSE_GRID_COLUMNS}`}>
      {items.map(item =>
        item.kind === "path" ? (
          // A path is followed from its own page, never enrolled here.
          <PathCard key={item.id} listing={item} />
        ) : (
          <CourseCard
            key={item.id}
            listing={item}
            signedIn={signedIn}
            enrolled={Boolean(item.release_id && enrolledByRelease.has(item.release_id))}
            enrollmentId={item.release_id ? enrolledByRelease.get(item.release_id) : undefined}
            enrolling={enrollingId === item.id}
            onEnroll={onEnroll}
          />
        ),
      )}
    </section>
  );
}
