"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Avatar } from "@/shared/ui/antd";
import {
  BookOpen,
  Clock,
  GraduationCap,
  Layers,
  Star,
  UserRound,
} from "lucide-react";

import { Badge, Button, CoverArt } from "@/shared/ui";

import { coursePath, creatorPath, signUpForCourseHref, startLearningHref } from "./links";
import {
  formatCount,
  formatDuration,
  levelLabel,
} from "./market-model";
import type { ListingView } from "./types";

export interface CourseCardProps {
  listing: ListingView;
  enrolled: boolean;
  enrollmentId?: string;
  signedIn: boolean;
  enrolling?: boolean;
  onEnroll: (listing: ListingView) => void;
}

/**
 * One catalog card (mockup 03): cover, creator + compact rating, two-line title
 * and description, real metadata, Free price and a full-width action. Missing
 * covers use the deterministic design-system artwork, never a fake screenshot.
 */
export function CourseCard({
  listing,
  enrolled,
  enrollmentId,
  signedIn,
  enrolling = false,
  onEnroll,
}: CourseCardProps) {
  const { t } = useTranslation();
  const countText = (count: number, singular: string, plural: string) =>
    t(count === 1 ? singular : plural, { count });
  const popular = listing.rating_count >= 5;
  // The public listing has no created/published timestamp, so "New" cannot be
  // derived honestly; every listing is free (price is hard-coded), so "Free"
  // is the honest fallback badge.
  const coverBadge = popular ? ("popular" as const) : ("free" as const);
  const level = levelLabel(listing.level);
  const duration = formatDuration(listing.duration_minutes);
  const creatorName = listing.creator?.display_name?.trim() || t("Unknown creator");
  const creatorHref = listing.creator?.id ? creatorPath(listing.creator.id) : null;
  const coverAlt = t("Course cover: {{title}}", { title: listing.title });
  const hasRating = listing.rating_avg !== null && listing.rating_count > 0;

  let action: React.ReactNode;
  if (enrolled && enrollmentId) {
    action = (
      <Button block href={startLearningHref(enrollmentId)}>
        {t("Start learning")}
      </Button>
    );
  } else if (!signedIn) {
    action = (
      <Button block href={signUpForCourseHref(listing.id)}>
        {t("Enroll now")}
      </Button>
    );
  } else if (listing.release_id) {
    action = (
      <Button block loading={enrolling} onClick={() => onEnroll(listing)}>
        {t("Enroll now")}
      </Button>
    );
  } else {
    action = (
      <Button block variant="secondary" href={coursePath(listing.id)}>
        {t("View course")}
      </Button>
    );
  }

  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-card border border-border bg-card shadow-card transition-shadow duration-[var(--motion-base)] hover:shadow-raised">
      <div className="relative aspect-[16/9] w-full overflow-hidden bg-secondary">
        {listing.cover_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- catalog covers are public upload URLs; the image optimizer allowlist does not include them
          <img
            src={listing.cover_url}
            alt={coverAlt}
            className="h-full w-full object-cover"
            loading="lazy"
          />
        ) : (
          <CoverArt seed={listing.id} title={listing.title} />
        )}
        {coverBadge === "popular" ? (
          <Badge tone="warning" className="absolute left-2.5 top-2.5 shadow-card">
            {t("Popular")}
          </Badge>
        ) : (
          <Badge tone="success" className="absolute left-2.5 top-2.5 shadow-card">
            {t("Free")}
          </Badge>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-card">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Avatar
              size={22}
              src={listing.creator?.avatar_url ?? undefined}
              icon={listing.creator?.avatar_url ? undefined : <UserRound size={12} />}
              aria-hidden="true"
            />
            {creatorHref ? (
              <Link href={creatorHref} className="min-w-0 truncate hover:underline">
                {creatorName}
              </Link>
            ) : (
              <span className="min-w-0 truncate">{creatorName}</span>
            )}
          </div>
          {hasRating ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-label text-foreground">
              <Star
                size={13}
                aria-hidden="true"
                className="fill-[color:var(--color-star)] text-[color:var(--color-star)]"
              />
              {listing.rating_avg!.toFixed(1)}
              <span className="font-normal text-muted-foreground">
                ({formatCount(listing.rating_count)})
              </span>
            </span>
          ) : null}
        </div>

        <h2 className="line-clamp-2 text-size-lg font-heading text-foreground" title={listing.title}>
          <Link href={coursePath(listing.id)} className="text-inherit hover:underline">
            {listing.title}
          </Link>
        </h2>

        {listing.description ? (
          <p className="line-clamp-2 text-size-compact leading-5 text-muted-foreground">
            {listing.description}
          </p>
        ) : null}

        <dl className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-size-micro text-muted-foreground">
          <div className="flex items-center gap-1">
            <Layers size={13} aria-hidden="true" />
            <dt className="sr-only">{t("Modules")}</dt>
            <dd>{countText(listing.module_count, "{{count}} module", "{{count}} modules")}</dd>
          </div>
          <div className="flex items-center gap-1">
            <BookOpen size={13} aria-hidden="true" />
            <dt className="sr-only">{t("Lessons")}</dt>
            <dd>{countText(listing.lesson_count, "{{count}} lesson", "{{count}} lessons")}</dd>
          </div>
          {duration ? (
            <div className="flex items-center gap-1">
              <Clock size={13} aria-hidden="true" />
              <dt className="sr-only">{t("Duration")}</dt>
              <dd>{duration}</dd>
            </div>
          ) : null}
          {level ? (
            <div className="flex items-center gap-1">
              <GraduationCap size={13} aria-hidden="true" />
              <dt className="sr-only">{t("Level")}</dt>
              <dd>{t(level)}</dd>
            </div>
          ) : null}
        </dl>

        <div className="mt-auto flex items-center justify-between gap-2 pt-2">
          {hasRating ? (
            <span className="text-size-micro text-muted-foreground">
              {countText(listing.rating_count, "{{count}} review", "{{count}} reviews")}
            </span>
          ) : null}
        </div>
        <div className="pt-1.5">{action}</div>
      </div>
    </article>
  );
}
