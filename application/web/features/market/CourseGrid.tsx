"use client";

import { Empty, Button } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { CourseCard } from "./CourseCard";
import { PathCard } from "./PathCard";
import type { ListingView } from "./types";

/**
 * Below `sm` a card takes the full width, so 390 px is one column and 900 px
 * is two. The rail only appears at 1400 px, where four columns still leave each
 * card wider than 190 px.
 */
export const COURSE_GRID_COLUMNS =
  "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 min-[1400px]:grid-cols-4";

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
      <Empty
        description={t("No courses match these filters.")}
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        className="!my-12"
      >
        {onReset ? (
          <Button onClick={onReset}>{t("Reset filters")}</Button>
        ) : null}
      </Empty>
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
