"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";

import { Card } from "@/shared/ui/antd";
import { Badge, Button, buttonClass } from "@/shared/ui";
import { EditLink } from "@/features/studio/EditLink";
import { listingStateLabel } from "@/features/studio/labels";
import type { AuthoredCourse } from "@/features/studio/useAuthoredCourses";

const resumeClass = buttonClass({ variant: "ink", size: "sm" });
// Hover and focus come from tokens only: strong border, raised elevation and the
// control-lift distance on hover, the standard ring on keyboard focus. The
// lift honours prefers-reduced-motion.
const cardHover =
  "transition-[border-color,box-shadow,transform] duration-[var(--motion-base)] hover:border-border-strong hover:shadow-raised hover:-translate-y-[var(--control-lift)] motion-reduce:transition-none motion-reduce:hover:translate-y-0";
// The stretched target that makes the whole card clickable. Inner controls
// carry `relative` so they paint and click above it; nothing else does, so
// every other point of the card opens the course.
const cardTarget =
  "absolute inset-0 rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring";

/** The user's own enrollment in a created course, as the card needs it to offer Resume. */
export interface OwnEnrollment {
  href: string;
  completed: boolean;
}

/**
 * A course the user authored. The card carries exactly one action for its
 * state — Edit while it is a draft; Start learning, Resume or Review once it
 * has a published release — and the card itself opens that same destination.
 * Deletion has one home, the studio editor's settings.
 */
export function CreatedCourseCard({
  item,
  editHref,
  enrollment,
  busy,
  error,
  onStart,
}: {
  item: AuthoredCourse;
  editHref: string;
  /** The user's own enrollment in this course, if they already started it. */
  enrollment: OwnEnrollment | null;
  busy: boolean;
  /** Failure of this card's own enrollment attempt. */
  error: string;
  onStart: () => void;
}) {
  const { t } = useTranslation();
  const { course, latestRelease, listing } = item;
  const modules = course.modules.length;
  const published = latestRelease !== null;
  const openLabel = t("Open {{title}}", { title: course.title });

  // Where the card opens: the editor while it is a draft, the enrollment's
  // place once the creator has started it. A published course the creator has
  // not enrolled in has no href yet, so the card starts it like the button.
  const targetHref = published ? enrollment?.href ?? null : editHref;

  const action = enrollment ? (
    <Link href={enrollment.href} className={`${resumeClass} relative`}>
      {enrollment.completed ? t("Review course") : t("Resume")}
    </Link>
  ) : published ? (
    <Button
      type="button"
      variant="primary"
      size="sm"
      loading={busy}
      disabled={busy}
      onClick={onStart}
      className="relative"
    >
      {t("Start learning")}
    </Button>
  ) : (
    <span className="relative">
      <EditLink href={editHref} title={course.title} />
    </span>
  );

  return (
    <Card
      variant="outlined"
      className={`relative border-border bg-card ${cardHover}`}
      styles={{ body: { padding: 18 } }}
    >
      {targetHref ? (
        <Link href={targetHref} aria-label={openLabel} className={cardTarget} />
      ) : (
        <button
          type="button"
          aria-label={openLabel}
          disabled={busy}
          onClick={onStart}
          className={`${cardTarget} cursor-pointer`}
        />
      )}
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
          <div className="relative flex flex-wrap items-center gap-2">{action}</div>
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
