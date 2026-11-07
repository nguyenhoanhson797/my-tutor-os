"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Rate } from "@/shared/ui/antd";
import { BookOpen, Clock, Layers, UserRound } from "lucide-react";
import { Badge, CoverArt } from "@/shared/ui";

import { PlatformApiError, platformFetch } from "@/features/platform/api";

import { creatorPath, signUpForCourseHref, startLearningHref } from "./links";
import { ReportForm, ReviewForm } from "./ReviewForm";
import type { ListingDetail, ListingView, PageResult, ReviewView } from "./types";
import { useCatalogEnrollments } from "./useCatalogEnrollments";

type ListingStatus = "loading" | "ready" | "missing" | "error";
type ReviewsStatus = "idle" | "loading" | "ready" | "error";

function levelLabel(level: ListingView["level"]): string {
  if (level === "beginner") return "Beginner";
  if (level === "intermediate") return "Intermediate";
  if (level === "advanced") return "Advanced";
  return "";
}

/**
 * Public course detail. Anonymous visitors get listing metadata only: the API
 * returns no release for them, and no lesson body is ever rendered here.
 * Reviews are enrolled-only, list and form alike.
 */
export function MarketCourseDetail({ listingId }: { listingId: string }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ListingStatus>("loading");
  const [detail, setDetail] = useState<ListingDetail | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [reviews, setReviews] = useState<ReviewView[]>([]);
  const [reviewsStatus, setReviewsStatus] = useState<ReviewsStatus>("idle");
  const [reviewsAttempt, setReviewsAttempt] = useState(0);
  const [actionError, setActionError] = useState("");
  const {
    signedIn,
    enrolledByRelease,
    enrollingId,
    error: enrollError,
    enrollmentsError,
    retryEnrollments,
    enroll,
  } = useCatalogEnrollments();

  const countText = (count: number, singular: string, plural: string) =>
    t(count === 1 ? singular : plural, { count });

  useEffect(() => {
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the request below is the external system this state mirrors
    setStatus("loading");
    void platformFetch<ListingDetail>(`/catalog/listings/${encodeURIComponent(listingId)}`)
      .then(value => {
        if (!active) return;
        setDetail(value);
        setStatus("ready");
      })
      .catch(cause => {
        if (!active) return;
        // Only a real 404 means the course is gone; 429/500 are transient and retryable.
        setStatus(cause instanceof PlatformApiError && cause.status === 404 ? "missing" : "error");
      });
    return () => {
      active = false;
    };
  }, [listingId, attempt]);

  const listing = detail?.listing ?? null;
  const enrollmentId = listing?.release_id ? enrolledByRelease.get(listing.release_id) : undefined;
  const enrolled = Boolean(enrollmentId);

  useEffect(() => {
    if (!enrolled) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the previous listing's reviews when the gate closes
      setReviews([]);
      setReviewsStatus("idle");
      return;
    }
    let active = true;
    setReviewsStatus("loading");
    void platformFetch<PageResult<ReviewView>>(
      `/catalog/listings/${encodeURIComponent(listingId)}/reviews?limit=50`,
    )
      .then(result => {
        if (!active) return;
        setReviews(result.items);
        setReviewsStatus("ready");
      })
      .catch(() => {
        if (active) setReviewsStatus("error");
      });
    return () => {
      active = false;
    };
  }, [listingId, enrolled, reviewsAttempt]);

  async function refreshListing() {
    try {
      const value = await platformFetch<ListingDetail>(`/catalog/listings/${encodeURIComponent(listingId)}`);
      setDetail(value);
    } catch {
      // The review is saved. The header keeps its previous numbers until the next visit.
    }
  }

  if (status === "missing") {
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-12 text-center">
        <h1 className="text-2xl font-semibold text-foreground">{t("This course is not available.")}</h1>
        <Link href="/discover" className="text-primary hover:underline">
          {t("Back to Discover")}
        </Link>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-12 text-center">
        <h1 className="text-2xl font-semibold text-foreground">{t("This course could not be loaded.")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("The course service is temporarily unavailable. Try again in a moment.")}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button type="primary" onClick={() => setAttempt(value => value + 1)}>
            {t("Retry")}
          </Button>
          <Link href="/discover" className="text-primary hover:underline">
            {t("Back to Discover")}
          </Link>
        </div>
      </div>
    );
  }

  if (status === "loading" || !listing) {
    return <p role="status">{t("Loading course…")}</p>;
  }

  const creatorName = listing.creator?.display_name?.trim() || t("Unknown creator");
  const release = detail?.release;

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-8">
      <header className="overflow-hidden rounded-card border border-border bg-card shadow-card">
        <div className="grid gap-6 p-5 sm:p-6 md:grid-cols-[minmax(0,1fr)_300px] md:items-start">
        <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="info">{t("Course")}</Badge>
          {listing.topic ? <span className="text-sm text-muted-foreground">{listing.topic}</span> : null}
          {listing.level ? <span className="text-sm text-muted-foreground">{t(levelLabel(listing.level))}</span> : null}
        </div>
        <h1 className="text-[32px] font-extrabold leading-tight tracking-tight text-foreground">{listing.title}</h1>
        {listing.description ? (
          <p className="max-w-2xl text-base leading-7 text-muted-foreground">{listing.description}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-secondary text-muted-foreground">
              <UserRound size={14} aria-hidden="true" />
            </span>
            {listing.creator?.id ? (
              <Link href={creatorPath(listing.creator.id)} className="font-semibold text-foreground hover:text-primary">
                {creatorName}
              </Link>
            ) : (
              <span className="font-semibold text-foreground">{creatorName}</span>
            )}
          </span>
          {listing.rating_avg !== null && listing.rating_count > 0 ? (
            <span className="flex items-center gap-2">
              <Rate
                disabled
                allowHalf
                value={listing.rating_avg}
                className="!text-sm"
                style={{ color: "var(--warning-foreground)" }}
                aria-hidden="true"
              />
              <span>{listing.rating_avg.toFixed(1)}</span>
              <span>{countText(listing.rating_count, "{{count}} review", "{{count}} reviews")}</span>
            </span>
          ) : (
            <span>{t("No ratings yet")}</span>
          )}
        </div>
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
          <div>
            <dt className="sr-only">{t("Modules")}</dt>
            <dd>{countText(listing.module_count, "{{count}} module", "{{count}} modules")}</dd>
          </div>
          <div>
            <dt className="sr-only">{t("Lessons")}</dt>
            <dd>{countText(listing.lesson_count, "{{count}} lesson", "{{count}} lessons")}</dd>
          </div>
          {listing.duration_minutes ? (
            <div>
              <dt className="sr-only">{t("Duration")}</dt>
              <dd>{t("{{count}} min", { count: listing.duration_minutes })}</dd>
            </div>
          ) : null}
        </dl>
        <div className="flex flex-wrap items-center gap-3">
          {!signedIn ? (
            <Button type="primary" size="large" href={signUpForCourseHref(listing.id)}>
              {t("Enroll now")}
            </Button>
          ) : enrolled && enrollmentId ? (
            <Button type="primary" size="large" href={startLearningHref(enrollmentId)}>
              {t("Start learning")}
            </Button>
          ) : (
            <Button
              type="primary"
              size="large"
              loading={enrollingId === listing.id}
              disabled={!listing.release_id}
              onClick={() => void enroll(listing)}
            >
              {listing.release_id ? t("Enroll now") : t("View course")}
            </Button>
          )}
          <Button size="large" href="/discover">
            {t("Back to Discover")}
          </Button>
        </div>
        {enrollmentsError ? (
          <p role="alert" className="text-sm text-destructive">
            {enrollmentsError}{" "}
            <Button type="link" size="small" className="!px-1" onClick={retryEnrollments}>
              {t("Retry")}
            </Button>
          </p>
        ) : null}
        {enrollError ? (
          <p role="alert" className="text-sm text-destructive">
            {enrollError}
          </p>
        ) : null}
        {actionError ? (
          <p role="alert" className="text-sm text-destructive">
            {actionError}
          </p>
        ) : null}
        </div>
        <div className="order-first overflow-hidden rounded-xl border border-border bg-secondary md:order-none">
          <div className="aspect-[16/9] w-full">
            {listing.cover_url ? (
              // eslint-disable-next-line @next/next/no-img-element -- public catalog cover URLs are outside the image optimizer allowlist
              <img
                src={listing.cover_url}
                alt={t("Course cover")}
                className="h-full w-full object-cover"
              />
            ) : (
              <CoverArt seed={listing.id} title={listing.title} />
            )}
          </div>
        </div>
        </div>
      </header>

      <section aria-labelledby="market-syllabus-heading" className="space-y-3">
        <h2 id="market-syllabus-heading" className="text-lg font-bold text-foreground">
          {t("Syllabus")}
        </h2>
        {release ? (
          <div className="space-y-3">
            {release.modules.map(module => (
              <article
                key={module.id}
                className="overflow-hidden rounded-card border border-border bg-card shadow-card"
              >
                <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
                  <h3 className="text-sm font-semibold text-foreground">{module.title}</h3>
                  <span className="text-xs text-muted-foreground">
                    {countText(module.lessons.length, "{{count}} lesson", "{{count}} lessons")}
                  </span>
                </header>
                <ol className="divide-y divide-border">
                  {module.lessons.map((lesson, index) => (
                    <li key={lesson.id} className="flex items-center gap-3 px-4 py-2.5">
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-secondary text-[11px] font-semibold text-muted-foreground">
                        {index + 1}
                      </span>
                      <span className="text-sm text-foreground">{lesson.title}</span>
                    </li>
                  ))}
                </ol>
              </article>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {signedIn ? t("The syllabus is not available.") : t("Sign in to view the syllabus.")}
          </p>
        )}
      </section>

      <section aria-labelledby="market-reviews-heading" className="space-y-3">
        <h2 id="market-reviews-heading" className="text-lg font-bold text-foreground">
          {t("Reviews")}
        </h2>
        {!signedIn ? (
          <p className="text-sm text-muted-foreground">{t("Sign in to read reviews.")}</p>
        ) : enrollmentsError ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {enrollmentsError}{" "}
            <Button type="link" size="small" className="!px-1" onClick={retryEnrollments}>
              {t("Retry")}
            </Button>
          </p>
        ) : !enrolled ? (
          <p className="text-sm text-muted-foreground">{t("You can review this course after you enroll.")}</p>
        ) : reviewsStatus === "loading" || reviewsStatus === "idle" ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("Loading reviews…")}
          </p>
        ) : reviewsStatus === "error" ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {t("Reviews could not be loaded.")}{" "}
            <Button type="link" size="small" className="!px-1" onClick={() => setReviewsAttempt(value => value + 1)}>
              {t("Retry")}
            </Button>
          </p>
        ) : reviews.length ? (
          <ul className="space-y-3">
            {reviews.map(review => (
              <li key={review.id} className="rounded-xl border border-border bg-card p-4">
                <p className="text-sm font-medium text-foreground">
                  {t("{{rating}} out of 5", { rating: review.rating })}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">{review.text}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("No reviews yet.")}</p>
        )}
        {enrolled ? (
          <ReviewForm
            listingId={listingId}
            submit={(path, options) => platformFetch(path, options)}
            onSubmitted={review => {
              setReviews(previous => [...previous, review]);
              setReviewsStatus("ready");
              void refreshListing();
            }}
            onError={setActionError}
          />
        ) : null}
      </section>

      {signedIn ? (
        <ReportForm listingId={listingId} submit={(path, options) => platformFetch(path, options)} onError={setActionError} />
      ) : null}
      </div>

      <aside className="space-y-4">
        <section className="rounded-card border border-border bg-card p-4 shadow-card">
          <h2 className="text-sm font-semibold text-foreground">{t("Course at a glance")}</h2>
          <dl className="mt-3 space-y-2.5 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2 text-muted-foreground">
                <Layers size={15} aria-hidden="true" />
                {t("Modules")}
              </dt>
              <dd className="font-medium text-foreground">{listing.module_count}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2 text-muted-foreground">
                <BookOpen size={15} aria-hidden="true" />
                {t("Lessons")}
              </dt>
              <dd className="font-medium text-foreground">{listing.lesson_count}</dd>
            </div>
            {listing.duration_minutes ? (
              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-2 text-muted-foreground">
                  <Clock size={15} aria-hidden="true" />
                  {t("Duration")}
                </dt>
                <dd className="font-medium text-foreground">
                  {t("{{count}} min", { count: listing.duration_minutes })}
                </dd>
              </div>
            ) : null}
            {listing.level ? (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">{t("Level")}</dt>
                <dd className="font-medium text-foreground">{t(levelLabel(listing.level))}</dd>
              </div>
            ) : null}
          </dl>
        </section>

        <section className="rounded-card border border-border bg-card p-4 shadow-card">
          <h2 className="text-sm font-semibold text-foreground">{t("Creator")}</h2>
          <div className="mt-3 flex items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-secondary text-sm font-semibold uppercase text-muted-foreground">
              {creatorName.slice(0, 1)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">{creatorName}</p>
              {listing.creator?.id ? (
                <Link
                  href={creatorPath(listing.creator.id)}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  {t("View creator")}
                </Link>
              ) : null}
            </div>
          </div>
        </section>

        <section className="rounded-card border border-border bg-[var(--color-surface-subtle)] p-4">
          <p className="text-sm font-semibold text-foreground">{t("No payment required")}</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {t("Enroll and start learning right away.")}
          </p>
        </section>
      </aside>
    </div>
  );
}
