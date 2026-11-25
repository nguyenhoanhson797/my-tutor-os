"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";

import { Card } from "@/shared/ui/antd";
import { Badge, Button, buttonClass } from "@/shared/ui";
import { EditLink } from "@/features/studio/EditLink";
import { listingStateLabel } from "@/features/studio/labels";
import type { AuthoredCourse } from "@/features/studio/useAuthoredCourses";

const resumeClass = buttonClass({ variant: "ink", size: "sm" });

/** The user's own enrollment in a created course, as the card needs it to offer Resume. */
export interface OwnEnrollment {
  href: string;
  completed: boolean;
}

/**
 * A course the user authored. Once it has a published release the creator can start it like any
 * learner: enroll in the release, then open the course. Without a release there is nothing to
 * enroll in, so the control is a disabled button that says why, never a link to a missing course.
 */
export function CreatedCourseCard({
  item,
  editHref,
  enrollment,
  busy,
  error,
  onStart,
  onDelete,
}: {
  item: AuthoredCourse;
  editHref: string;
  /** The user's own enrollment in this course, if they already started it. */
  enrollment: OwnEnrollment | null;
  busy: boolean;
  /** Failure of this card's own enrollment attempt. */
  error: string;
  onStart: () => void;
  /** Opens the archive-or-delete confirmation. Every course on this card is one the user owns. */
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  const { course, latestRelease, listing } = item;
  const modules = course.modules.length;
  const explanationId = `created-course-${course.id}-explanation`;
  const published = latestRelease !== null;

  const action = enrollment ? (
    <Link href={enrollment.href} className={resumeClass}>
      {enrollment.completed ? t("Review course") : t("Resume")}
    </Link>
  ) : (
    <Button
      type="button"
      variant="primary"
      size="sm"
      loading={busy}
      disabled={busy || !published}
      aria-describedby={!published ? explanationId : undefined}
      onClick={onStart}
    >
      {t("Start learning")}
    </Button>
  );

  return (
    <Card variant="outlined" className="border-border bg-card" styles={{ body: { padding: 18 } }}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {published ? (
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
        <div className="flex w-full shrink-0 flex-col items-start gap-1.5 self-start sm:w-auto sm:items-end">
          <div className="flex flex-wrap items-center gap-2">
            <EditLink href={editHref} title={course.title} />
            {action}
            {onDelete ? (
              <Button type="button" variant="danger-soft" size="sm" onClick={onDelete}>
                {t("Delete course")}
              </Button>
            ) : null}
          </div>
          {!enrollment && !published ? (
            <p
              id={explanationId}
              className="max-w-reading text-xs text-muted-foreground sm:text-right"
            >
              {t("Publish this course to start learning it.")}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-xs text-destructive-soft-foreground sm:text-right">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
