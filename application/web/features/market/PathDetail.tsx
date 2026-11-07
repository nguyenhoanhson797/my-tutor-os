"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Popconfirm, Rate } from "@/shared/ui/antd";
import { ArrowRight, BookOpen, Clock, Layers, UserRound } from "lucide-react";
import { Badge, CoverArt } from "@/shared/ui";

import { PlatformApiError, loadSession, platformFetch } from "@/features/platform/api";

import { creatorPath, signUpForPathHref } from "./links";
import type { PathDetail as PathDetailData, PathListingDetail, PathProgress, PageResult, PathSummary } from "./types";

type DetailStatus = "loading" | "ready" | "missing" | "error" | "not-a-path";
type FollowStatus = "unknown" | "loading" | "followed" | "not-followed" | "error";

interface FollowedEntry {
  path: PathSummary;
  progress: PathProgress;
}

function levelLabel(level: PathDetailData["level"]): string {
  if (level === "beginner") return "Beginner";
  if (level === "intermediate") return "Intermediate";
  if (level === "advanced") return "Advanced";
  return "";
}

/**
 * Public learning-path detail, served by the approved path listing
 * (`GET /catalog/listings/{id}` answers `{listing, path}`). Courses render in
 * path order; a course the viewer cannot read shows the backend's honest
 * `{position, hidden: true}` marker and nothing else. Following is the only
 * action: paths take no reviews and there is no enrollment.
 */
export function PathDetail({ listingId }: { listingId: string }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<DetailStatus>("loading");
  const [detail, setDetail] = useState<PathListingDetail | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [signedIn, setSignedIn] = useState(false);
  const [followStatus, setFollowStatus] = useState<FollowStatus>("unknown");
  const [working, setWorking] = useState(false);
  const [actionError, setActionError] = useState("");

  const countText = (count: number, singular: string, plural: string) =>
    t(count === 1 ? singular : plural, { count });

  useEffect(() => {
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the request below is the external system this state mirrors
    setStatus("loading");
    void loadSession()
      .then(session => {
        if (active) setSignedIn(Boolean(session.user));
      })
      .catch(() => {
        if (active) setSignedIn(false);
      });
    void platformFetch<PathListingDetail>(`/catalog/listings/${encodeURIComponent(listingId)}`)
      .then(value => {
        if (!active) return;
        if (value.listing.kind !== "path" || !value.path) {
          setStatus("not-a-path");
          return;
        }
        setDetail(value);
        setStatus("ready");
      })
      .catch(cause => {
        if (!active) return;
        // Only a real 404 means the path is gone; 429/500 are transient and retryable.
        setStatus(cause instanceof PlatformApiError && cause.status === 404 ? "missing" : "error");
      });
    return () => {
      active = false;
    };
  }, [listingId, attempt]);

  const path = detail?.path ?? null;

  useEffect(() => {
    if (!signedIn || !path) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the follow guess when the gate closes
      setFollowStatus("unknown");
      return;
    }
    let active = true;
    setFollowStatus("loading");
    void platformFetch<PageResult<FollowedEntry>>("/paths/following?limit=100")
      .then(result => {
        if (!active) return;
        const followed = result.items.some(item => item.path.id === path.id);
        setFollowStatus(followed ? "followed" : "not-followed");
      })
      .catch(() => {
        if (active) setFollowStatus("error");
      });
    return () => {
      active = false;
    };
  }, [signedIn, path]);

  async function follow() {
    if (!path) return;
    setWorking(true);
    setActionError("");
    try {
      await platformFetch<{ followed: boolean }>(`/paths/${encodeURIComponent(path.id)}/follow`, {
        method: "POST",
        body: {},
        idempotencyKey: crypto.randomUUID(),
      });
      setFollowStatus("followed");
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t("Following failed. Please try again."));
    } finally {
      setWorking(false);
    }
  }

  async function unfollow() {
    if (!path) return;
    setWorking(true);
    setActionError("");
    try {
      await platformFetch<{ followed: boolean }>(`/paths/${encodeURIComponent(path.id)}/follow`, {
        method: "DELETE",
      });
      setFollowStatus("not-followed");
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t("Unfollowing failed. Please try again."));
    } finally {
      setWorking(false);
    }
  }

  if (status === "missing") {
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-12 text-center">
        <h1 className="text-2xl font-semibold text-foreground">{t("This path is not available.")}</h1>
        <Link href="/discover" className="text-primary hover:underline">
          {t("Back to Discover")}
        </Link>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-12 text-center">
        <h1 className="text-2xl font-semibold text-foreground">{t("This path could not be loaded.")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("The path service is temporarily unavailable. Try again in a moment.")}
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

  if (status === "not-a-path") {
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-12 text-center">
        <h1 className="text-2xl font-semibold text-foreground">{t("This listing is not a learning path.")}</h1>
        <Link href="/discover" className="text-primary hover:underline">
          {t("Back to Discover")}
        </Link>
      </div>
    );
  }

  if (status === "loading" || !detail || !path) {
    return (
      <p role="status" className="mx-auto max-w-5xl">
        {t("Loading path…")}
      </p>
    );
  }

  const listing = detail.listing;
  const creatorName = listing.creator?.display_name?.trim() || path.creator?.display_name?.trim() || t("Unknown creator");
  const creatorId = listing.creator?.id || path.creator?.id || null;
  const orderedItems = [...path.items].sort((left, right) => left.position - right.position);

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-8">
      <header className="overflow-hidden rounded-card border border-border bg-card shadow-card">
        <div className="grid gap-6 p-5 sm:p-6 md:grid-cols-[minmax(0,1fr)_300px] md:items-start">
        <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="info">{t("Learning path")}</Badge>
          {path.topic ? <span className="text-sm text-muted-foreground">{path.topic}</span> : null}
          {levelLabel(path.level) ? (
            <span className="text-sm text-muted-foreground">{t(levelLabel(path.level))}</span>
          ) : null}
        </div>
        <h1 className="text-[32px] font-extrabold leading-tight tracking-tight text-foreground">{listing.title}</h1>
        {listing.description || path.description ? (
          <p className="max-w-2xl text-base leading-7 text-muted-foreground">
            {listing.description || path.description}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-secondary text-muted-foreground">
              <UserRound size={14} aria-hidden="true" />
            </span>
            {creatorId ? (
              <Link href={creatorPath(creatorId)} className="font-semibold text-foreground hover:text-primary">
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
            <dt className="sr-only">{t("Courses")}</dt>
            <dd>{countText(path.item_count, "{{count}} course", "{{count}} courses")}</dd>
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
            <Button type="primary" size="large" href={signUpForPathHref(listingId)}>
              {t("Sign up to follow")}
            </Button>
          ) : followStatus === "followed" ? (
            <Popconfirm
              title={t("Stop following this path?")}
              okText={t("Stop following")}
              cancelText={t("Cancel")}
              onConfirm={() => void unfollow()}
            >
              <Button size="large" disabled={working}>
                {t("Following")}
              </Button>
            </Popconfirm>
          ) : followStatus === "not-followed" || followStatus === "error" ? (
            <Button
              type="primary"
              size="large"
              loading={working}
              disabled={followStatus === "error"}
              onClick={() => void follow()}
            >
              {t("Follow")}
            </Button>
          ) : null}
          <Button size="large" href="/discover">
            {t("Back to Discover")}
          </Button>
        </div>
        {followStatus === "error" ? (
          <p role="alert" className="text-sm text-destructive">
            {t("Could not tell whether you follow this path.")}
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
                alt={t("Path cover")}
                className="h-full w-full object-cover"
              />
            ) : (
              <CoverArt seed={listing.id} title={listing.title} />
            )}
          </div>
        </div>
        </div>
      </header>

      <section aria-labelledby="market-path-courses-heading" className="space-y-3">
        <h2 id="market-path-courses-heading" className="text-lg font-bold text-foreground">
          {t("Courses in this path")}
        </h2>
        <ol className="space-y-3">
          {orderedItems.map((item, index) => (
            <li key={item.position} className="rounded-card border border-border bg-card shadow-card">
              {item.hidden ? (
                <p className="px-4 py-4 text-sm text-muted-foreground">
                  {t("A course in this path is not available to you.")}
                </p>
              ) : item.course ? (
                <div className="flex items-start gap-3 p-4">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold text-muted-foreground">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-foreground">
                      {item.course.listing_id ? (
                        <Link
                          href={`/courses/${encodeURIComponent(item.course.listing_id)}`}
                          className="hover:text-primary"
                        >
                          {item.course.title}
                        </Link>
                      ) : (
                        item.course.title
                      )}
                    </h3>
                    {item.note ? (
                      <p className="mt-1 text-sm leading-6 text-muted-foreground">{item.note}</p>
                    ) : null}
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <BookOpen size={13} aria-hidden="true" />
                        {countText(item.course.lesson_count, "{{count}} lesson", "{{count}} lessons")}
                      </span>
                      {item.course.duration_minutes ? (
                        <span className="inline-flex items-center gap-1">
                          <Clock size={13} aria-hidden="true" />
                          {t("{{count}} min", { count: item.course.duration_minutes })}
                        </span>
                      ) : null}
                    </p>
                  </div>
                  {item.course.listing_id ? (
                    <Link
                      href={`/courses/${encodeURIComponent(item.course.listing_id)}`}
                      className="hidden shrink-0 items-center gap-1 self-center text-sm font-semibold text-primary hover:underline sm:inline-flex"
                    >
                      {t("View course")}
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
        {path.hidden_item_count > 0 ? (
          <p className="text-sm text-muted-foreground">
            {countText(
              path.hidden_item_count,
              "{{count}} course in this path is not available to you.",
              "{{count}} courses in this path are not available to you.",
            )}
          </p>
        ) : null}
      </section>
      </div>

      <aside className="space-y-4">
        <section className="rounded-card border border-border bg-card p-4 shadow-card">
          <h2 className="text-sm font-semibold text-foreground">{t("Path at a glance")}</h2>
          <dl className="mt-3 space-y-2.5 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-2 text-muted-foreground">
                <Layers size={15} aria-hidden="true" />
                {t("Courses")}
              </dt>
              <dd className="font-medium text-foreground">{path.item_count}</dd>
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
            {levelLabel(path.level) ? (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">{t("Level")}</dt>
                <dd className="font-medium text-foreground">{t(levelLabel(path.level))}</dd>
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
              {creatorId ? (
                <Link
                  href={creatorPath(creatorId)}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  {t("View creator")}
                </Link>
              ) : null}
            </div>
          </div>
        </section>

        <section className="rounded-card border border-border bg-[var(--color-surface-subtle)] p-4">
          <p className="text-sm font-semibold text-foreground">{t("How paths work")}</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {t("Follow a path to keep it in your library. Take its courses in order, at your own pace.")}
          </p>
        </section>
      </aside>
    </div>
  );
}
