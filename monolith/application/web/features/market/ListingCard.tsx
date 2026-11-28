"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Avatar } from "@/shared/ui";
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
import { formatDuration, levelLabel } from "./market-model";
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
 * rating, title, description and metadata row; only the metadata items and the
 * action differ, so those come from the caller. Pure: it derives no enrollment
 * or follow state.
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

      <div className="flex min-w-0 flex-1 flex-col gap-2.5 p-card-lg">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-size-compact text-muted-foreground">
            <Avatar
              name={creatorName}
              size="sm"
              src={listing.creator?.avatar_url ?? undefined}
              icon={
                listing.creator?.avatar_url ? undefined : <UserRound size={13} />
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
            <span className="inline-flex shrink-0 items-center gap-1 text-size-compact font-label text-foreground">
              <Star
                size={14}
                aria-hidden="true"
                className="fill-[color:var(--color-star)] text-[color:var(--color-star)]"
              />
              {listing.rating_avg!.toFixed(1)}
              <span className="font-normal text-muted-foreground">
                (
                {countText(
                  t,
                  listing.rating_count,
                  "{{count}} review",
                  "{{count}} reviews",
                )}
                )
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
          <p className="line-clamp-3 text-size-sm leading-5 text-muted-foreground">
            {listing.description}
          </p>
        ) : null}

        <dl className="flex flex-wrap items-center gap-x-4 gap-y-2 text-size-compact text-muted-foreground">
          {variant === "course" && level ? (
            <MetaItem icon={<GraduationCap size={14} aria-hidden="true" />} label={t("Level")}>
              {t(level)}
            </MetaItem>
          ) : null}
          {variant === "path" ? (
            <MetaItem icon={<Route size={14} aria-hidden="true" />} label={t("Courses")}>
              {countText(
                t,
                listing.module_count,
                "{{count}} course",
                "{{count}} courses",
              )}
            </MetaItem>
          ) : null}
          <MetaItem icon={<BookOpen size={14} aria-hidden="true" />} label={t("Lessons")}>
            {countText(
              t,
              listing.lesson_count,
              "{{count}} lesson",
              "{{count}} lessons",
            )}
          </MetaItem>
          {variant === "course" ? (
            <MetaItem icon={<Layers size={14} aria-hidden="true" />} label={t("Modules")}>
              {countText(
                t,
                listing.module_count,
                "{{count}} module",
                "{{count}} modules",
              )}
            </MetaItem>
          ) : null}
          {duration ? (
            <MetaItem icon={<Clock size={14} aria-hidden="true" />} label={t("Duration")}>
              {duration}
            </MetaItem>
          ) : null}
        </dl>

        <div className="mt-auto pt-2">{action}</div>
      </div>
    </article>
  );
}

interface MetaItemProps {
  icon?: React.ReactNode;
  label: string;
  children: React.ReactNode;
}

/** One metadata fact: a visible value, with its name kept for screen readers. */
function MetaItem({ icon, label, children }: MetaItemProps) {
  return (
    <div className="flex items-center gap-1.5">
      {icon ? <span className="inline-flex shrink-0">{icon}</span> : null}
      <dt className="sr-only">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
