"use client";

import { useTranslation } from "react-i18next";

import { Card } from "@/shared/ui/antd";
import { Badge } from "@/shared/ui";
import { EditLink } from "@/features/studio/EditLink";
import { listingStateLabel } from "@/features/studio/labels";
import type { AuthoredCourse } from "@/features/studio/useAuthoredCourses";

/** A course the user authored and is not enrolled in. */
export function CreatedCourseCard({
  item,
  editHref,
}: {
  item: AuthoredCourse;
  editHref: string;
}) {
  const { t } = useTranslation();
  const { course, latestRelease, listing } = item;
  const modules = course.modules.length;
  return (
    <Card variant="outlined" className="border-border bg-card" styles={{ body: { padding: 18 } }}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {latestRelease ? (
              <Badge tone="success">{t("Published")}</Badge>
            ) : (
              <Badge tone="neutral">{t("Draft")}</Badge>
            )}
            <span className="text-xs text-muted-foreground">
              {t(modules === 1 ? "{{count}} module" : "{{count}} modules", { count: modules })}
            </span>
          </div>
          <h3 className="mt-2 truncate text-base font-strong text-foreground">{course.title}</h3>
          <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">
            {course.description || t("No description yet.")}
          </p>
          {listing ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {t("Listing: {{state}}", { state: listingStateLabel(listing.state, t) })}
            </p>
          ) : null}
        </div>
        <div className="shrink-0 self-start">
          <EditLink href={editHref} title={course.title} />
        </div>
      </div>
    </Card>
  );
}
