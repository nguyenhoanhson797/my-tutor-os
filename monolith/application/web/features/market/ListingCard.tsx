"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Avatar } from "@/shared/ui/antd";
import {
  BookOpen,
  Clock,
  GraduationCap,
  Layers,
  Route,
  Star,
  UserRound,
} from "lucide-react";

import { CoverArt } from "@/shared/ui";

import { creatorPath } from "./links";
import { countText } from "@/shared/i18n/count";
import { formatCount, formatDuration, levelLabel } from "./market-model";
import type { ListingView } from "./types";

export interface ListingCardProps {
  listing: ListingView;
  /** A course is enrolled; a path is followed. The metadata rows differ. */
  variant: "course" | "path";
  href: string;
  /** Cover corner badge (Popular, Free, Learning path...). */
  badge: React.ReactNode;
  /** Primary action, rendered full width at the bottom. */
  action: React.ReactNode;
  /** Accessible cover label; defaults to a generic variant label. */
  coverAlt?: string;
}

/**
 * The one marketplace card. Course and path cards share the cover, creator,
 * rating, title, description and review-count recipe; only the metadata rows
 * and the action differ, so those come from the caller. Pure: it derives no
 * enrollment or follow state.
 */
export function ListingCard({
  listing,
  variant,
  href,
  badge,
  action,
  coverAlt,
}: ListingCardProps) {
  const { t } = useTranslation();
  const creatorName =
    listing.creator?.display_name?.trim() || t("Unknown creator");
  const creatorHref = listing.creator?.id ? creatorPath(listing.creator.id) : null;
  const duration = formatDuration(listing.duration_minutes);
  const level = levelLabel(listing.level);
  const hasRating = listing.rating_avg !== null && listing.rating_count > 0;
  const alt =
    coverAlt ??
    t(variant === "path" ? "Learning path cover: {{title}}" : "Course cover: {{title}}", {
      title: listing.title,
    });

  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-card border border-border bg-card shadow-card transition-shadow duration-[var(--motion-base)] hover:shadow-raised">
      <div className="relative aspect-[16/9] w-full overflow-hidden bg-secondary">
        {listing.cover_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- catalog covers are public upload URLs; the image optimizer allowlist does not include them
          <img
            src={listing.cover_url}
            alt={alt}
            className="h-full w-full object-cover"
            loading="lazy"
          />
        ) : (
          <CoverArt seed={listing.id} title={listing.title} />
        )}
        <div className="absolute left-2.5 top-2.5">{badge}</div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-card">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Avatar
              size={22}
              src={listing.creator?.avatar_url ?? undefined}
              icon={
                listing.creator?.avatar_url ? undefined : <UserRound size={12} />
              }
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

        <h2
          className="line-clamp-2 text-size-lg font-heading text-foreground"
          title={listing.title}
        >
          <Link href={href} className="text-inherit hover:underline">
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
            {variant === "path" ? (
              <Route size={13} aria-hidden="true" />
            ) : (
              <Layers size={13} aria-hidden="true" />
            )}
            <dt className="sr-only">
              {t(variant === "path" ? "Courses" : "Modules")}
            </dt>
            <dd>
              {countText(
                t,
                listing.module_count,
                variant === "path" ? "{{count}} course" : "{{count}} module",
                variant === "path" ? "{{count}} courses" : "{{count}} modules",
              )}
            </dd>
          </div>
          <div className="flex items-center gap-1">
            <BookOpen size={13} aria-hidden="true" />
            <dt className="sr-only">{t("Lessons")}</dt>
            <dd>
              {countText(
                t,
                listing.lesson_count,
                "{{count}} lesson",
                "{{count}} lessons",
              )}
            </dd>
          </div>
          {duration ? (
            <div className="flex items-center gap-1">
              <Clock size={13} aria-hidden="true" />
              <dt className="sr-only">{t("Duration")}</dt>
              <dd>{duration}</dd>
            </div>
          ) : null}
          {variant === "course" && level ? (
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
              {countText(
                t,
                listing.rating_count,
                "{{count}} review",
                "{{count}} reviews",
              )}
            </span>
          ) : null}
        </div>
        <div className="pt-1.5">{action}</div>
      </div>
    </article>
  );
}
