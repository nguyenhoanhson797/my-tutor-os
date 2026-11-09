"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Avatar } from "@/shared/ui/antd";
import { Clock, Layers, Route, Star, UserRound } from "lucide-react";

import { Badge, Button, CoverArt } from "@/shared/ui";

import { creatorPath, pathPath } from "./links";
import { formatCount, formatDuration } from "./market-model";
import type { ListingView } from "./types";

export interface PathCardProps {
  listing: ListingView;
}

/**
 * One learning-path card. A path is followed, never enrolled, so the action
 * links to the path page. Counts come from the listing: `module_count` is the
 * number of courses in the path and `lesson_count` the total across them.
 */
export function PathCard({ listing }: PathCardProps) {
  const { t } = useTranslation();
  const countText = (count: number, singular: string, plural: string) =>
    t(count === 1 ? singular : plural, { count });
  const duration = formatDuration(listing.duration_minutes);
  const creatorName = listing.creator?.display_name?.trim() || t("Unknown creator");
  const creatorHref = listing.creator?.id ? creatorPath(listing.creator.id) : null;
  const hasRating = listing.rating_avg !== null && listing.rating_count > 0;

  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-card border border-border bg-card shadow-card transition-shadow duration-[var(--motion-base)] hover:shadow-raised">
      <div className="relative aspect-[16/9] w-full overflow-hidden bg-secondary">
        {listing.cover_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- catalog covers are public upload URLs; the image optimizer allowlist does not include them
          <img
            src={listing.cover_url}
            alt={t("Learning path cover: {{title}}", { title: listing.title })}
            className="h-full w-full object-cover"
            loading="lazy"
          />
        ) : (
          <CoverArt seed={listing.id} title={listing.title} />
        )}
        <Badge tone="info" className="absolute left-2.5 top-2.5 shadow-card">
          {t("Learning path")}
        </Badge>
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
          <Link href={pathPath(listing.id)} className="text-inherit hover:underline">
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
            <Route size={13} aria-hidden="true" />
            <dt className="sr-only">{t("Courses")}</dt>
            <dd>{countText(listing.module_count, "{{count}} course", "{{count}} courses")}</dd>
          </div>
          <div className="flex items-center gap-1">
            <Layers size={13} aria-hidden="true" />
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
        </dl>

        <div className="mt-auto flex items-center justify-between gap-2 pt-2">
          {hasRating ? (
            <span className="text-size-micro text-muted-foreground">
              {countText(listing.rating_count, "{{count}} review", "{{count}} reviews")}
            </span>
          ) : null}
        </div>
        <div className="pt-1.5">
          <Button block variant="secondary" href={pathPath(listing.id)}>
            {t("View path")}
          </Button>
        </div>
      </div>
    </article>
  );
}
