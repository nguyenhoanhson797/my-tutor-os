"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  GraduationCap,
  Layers,
  Star,
} from "lucide-react";

import { Badge, Button } from "@/shared/ui";

import { HeroArt } from "./HeroArt";
import {
  coursePath,
  signUpForCourseHref,
  startLearningHref,
} from "./links";
import {
  formatCount,
  formatDuration,
  levelLabel,
  type FeaturedModel,
} from "./market-model";
import type { ListingView } from "./types";

export interface FeaturedCarouselProps {
  /** The operator's curated hero (or the buildFeatured fallback), already ordered. */
  featured: FeaturedModel[];
  signedIn: boolean;
  enrolledByRelease: ReadonlyMap<string, string>;
  enrollingId: string | null;
  onEnroll: (listing: ListingView) => void;
}

/**
 * The marketplace hero (mockup 03): a real top-reviewed course with its cover
 * art, real metadata and an enroll action, cycling through up to three courses.
 * No editorial copy is invented; the description is the listing's own. When an
 * operator has curated featured listings, this is their order (item 2).
 */
export function FeaturedCarousel({
  featured,
  signedIn,
  enrolledByRelease,
  enrollingId,
  onEnroll,
}: FeaturedCarouselProps) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  if (featured.length === 0) return null;

  const active = featured[index % featured.length];
  const listing = active.listing;
  const level = levelLabel(listing.level);
  const duration = formatDuration(listing.duration_minutes);
  const enrollmentId = listing.release_id
    ? enrolledByRelease.get(listing.release_id)
    : undefined;
  const enrolled = Boolean(enrollmentId);

  function step(delta: number) {
    setIndex(current => (current + delta + featured.length) % featured.length);
  }

  let primary: React.ReactNode;
  if (enrolled && enrollmentId) {
    primary = <Button href={startLearningHref(enrollmentId)}>{t("Start learning")}</Button>;
  } else if (!signedIn) {
    primary = (
      <Button href={signUpForCourseHref(listing.id)}>{t("Start learning")}</Button>
    );
  } else if (listing.release_id) {
    primary = (
      <Button loading={enrollingId === listing.id} onClick={() => onEnroll(listing)}>
        {t("Start learning")}
      </Button>
    );
  } else {
    primary = <Button href={coursePath(listing.id)}>{t("Start learning")}</Button>;
  }

  return (
    <section
      aria-label={t("Featured course")}
      aria-roledescription="carousel"
      className="relative overflow-hidden rounded-card border border-border bg-gradient-hero"
    >
      <div className="grid min-h-carousel md:min-h-carousel-md md:grid-cols-[minmax(0,1fr)_42%]">
        <div className="flex min-w-0 flex-col justify-center px-6 py-5 sm:px-8">
          <p className="text-size-micro font-heading uppercase tracking-[0.12em] text-hero-accent">
            {t(active.eyebrow)}
          </p>
          <h2 className="mt-2 max-w-2xl text-heading-1 text-hero-foreground sm:text-display">
            {listing.title}
          </h2>
          {listing.description ? (
            <p className="mt-2 max-w-xl line-clamp-2 text-sm leading-6 text-hero-muted-foreground">
              {listing.description}
            </p>
          ) : listing.creator?.display_name ? (
            <p className="mt-2 text-sm text-hero-muted-foreground">
              {t("Created by {{name}}", { name: listing.creator.display_name })}
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-hero-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Layers size={14} aria-hidden="true" />
              {t("{{count}} modules", { count: listing.module_count })}
            </span>
            {level ? (
              <span className="inline-flex items-center gap-1.5">
                <GraduationCap size={14} aria-hidden="true" />
                {t(level)}
              </span>
            ) : null}
            {duration ? (
              <span className="inline-flex items-center gap-1.5">
                <Clock size={14} aria-hidden="true" />
                {duration}
              </span>
            ) : null}
            {listing.rating_avg !== null && listing.rating_count > 0 ? (
              <span className="inline-flex items-center gap-1.5 font-label text-hero-foreground">
                <Star
                  size={14}
                  aria-hidden="true"
                  className="fill-[color:var(--color-star)] text-[color:var(--color-star)]"
                />
                {listing.rating_avg.toFixed(1)}
                <span className="font-normal text-hero-muted-foreground">
                  ({formatCount(listing.rating_count)})
                </span>
              </span>
            ) : null}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            {primary}
            <Button variant="secondary" href={coursePath(listing.id)}>
              {t("View details")}
            </Button>
          </div>
        </div>

        <div className="relative hidden overflow-hidden md:block">
          <HeroArt className="absolute inset-0 h-full w-full" />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[linear-gradient(90deg,var(--color-brand-soft)_0%,transparent_45%)]"
          />
          <Badge
            tone="info"
            className="absolute right-5 top-5 border border-surface/60 bg-surface/85 text-info shadow-card backdrop-blur"
          >
            {t("Featured")}
          </Badge>
        </div>
      </div>

      {featured.length > 1 ? (
        <div className="absolute right-3 top-3 z-10 flex items-center gap-2 md:bottom-4 md:right-4 md:top-auto">
          <div className="mr-1 flex items-center gap-1.5" aria-hidden="true">
            {featured.map((item, dotIndex) => (
              <span
                key={item.listing.id}
                className={`h-1.5 rounded-full transition-all ${
                  dotIndex === index % featured.length
                    ? "w-4 bg-primary"
                    : "w-1.5 bg-primary/30"
                }`}
              />
            ))}
          </div>
          <button
            type="button"
            aria-label={t("Previous featured course")}
            onClick={() => step(-1)}
            className="inline-flex h-control-sm w-control-sm items-center justify-center rounded-full border border-border bg-card/90 text-foreground shadow-card backdrop-blur hover:bg-card"
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={t("Next featured course")}
            onClick={() => step(1)}
            className="inline-flex h-control-sm w-control-sm items-center justify-center rounded-full border border-border bg-card/90 text-foreground shadow-card backdrop-blur hover:bg-card"
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <span className="sr-only" role="status">
        {t("Featured course {{current}} of {{total}}", {
          current: (index % featured.length) + 1,
          total: featured.length,
        })}
      </span>
    </section>
  );
}
