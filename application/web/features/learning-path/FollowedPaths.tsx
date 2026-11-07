"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button, Card, Progress, Skeleton } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { pathPath } from "@/features/market/links";
import type { ListingView, PageResult, PathProgress, PathSummary } from "@/features/market/types";
import { PlatformApiError, loadSession, platformFetch } from "@/features/platform/api";
import { signInHref } from "@/features/platform/shell/routes";

interface FollowedPathEntry {
  path: PathSummary;
  progress: PathProgress;
}

type PanelStatus = "loading" | "ready" | "error";
type SessionStatus = "loading" | "signed-in" | "anonymous";

const PAGE_SIZE = 25;

/**
 * The learning paths this learner follows, from `GET /paths/following`, with the
 * progress the backend derives from completed course enrollments. The follow
 * answer carries the path id only, so the marketplace link is resolved through
 * `GET /catalog/listings?kind=path` (signed-in callers get `path_id`); a path
 * without a listing row stays unlinked instead of pointing at a guessed URL.
 * A path with no courses shows no percentage at all — there is nothing measured.
 */
export function FollowedPaths() {
  const { t } = useTranslation();
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>("loading");
  const [status, setStatus] = useState<PanelStatus>("loading");
  const [entries, setEntries] = useState<FollowedPathEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [linkedByPath, setLinkedByPath] = useState<ReadonlyMap<string, string>>(new Map());
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let active = true;
    void loadSession()
      .then(session => {
        if (active) setSessionStatus(session.user ? "signed-in" : "anonymous");
      })
      .catch(() => {
        // The session service is unavailable, so the visitor cannot be identified.
        if (active) setSessionStatus("anonymous");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (sessionStatus !== "signed-in") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the panel when the gate closes
      setStatus("loading");
      setEntries([]);
      setNextCursor(null);
      return;
    }
    let active = true;
    setStatus("loading");
    void platformFetch<PageResult<FollowedPathEntry>>(`/paths/following?limit=${PAGE_SIZE}`)
      .then(result => {
        if (!active) return;
        setEntries(result.items);
        setNextCursor(result.next_cursor);
        setError("");
        setStatus("ready");
      })
      .catch(cause => {
        if (!active) return;
        setError(
          cause instanceof PlatformApiError
            ? cause.message
            : t("Your followed paths could not be loaded."),
        );
        setStatus("error");
      });
    // Marketplace listings resolve follow rows to their public `/paths/{listingId}` pages.
    void platformFetch<PageResult<ListingView>>("/catalog/listings?kind=path&limit=100")
      .then(result => {
        if (!active) return;
        const map = new Map<string, string>();
        for (const listing of result.items) {
          if (listing.path_id) map.set(listing.path_id, listing.id);
        }
        setLinkedByPath(map);
      })
      .catch(() => {
        if (active) setLinkedByPath(new Map());
      });
    return () => {
      active = false;
    };
    // `t` is excluded: a new translator identity must not restart the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionStatus, attempt]);

  const loadMore = useCallback(
    async (cursor: string) => {
      setLoadingMore(true);
      try {
        const result = await platformFetch<PageResult<FollowedPathEntry>>(
          `/paths/following?limit=${PAGE_SIZE}&cursor=${encodeURIComponent(cursor)}`,
        );
        setEntries(previous => [...previous, ...result.items]);
        setNextCursor(result.next_cursor);
      } catch (cause) {
        setError(
          cause instanceof PlatformApiError
            ? cause.message
            : t("Your followed paths could not be loaded."),
        );
        setStatus("error");
      } finally {
        setLoadingMore(false);
      }
    },
    [t],
  );

  const hasEntries = entries.length > 0;
  // Nothing is announced until the session and the first answer are known, so a
  // settled panel (header, rows) is only ever rendered with real data behind it.
  const initialLoading = sessionStatus === "loading" || (sessionStatus === "signed-in" && status === "loading");

  return (
    <Card
      variant="outlined"
      className="border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-card)]"
      styles={{ body: { padding: 20 } }}
    >
      {!initialLoading ? (
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--foreground)]">
            {t("Paths you follow")}
          </h2>
        </div>
      ) : null}

      {initialLoading ? (
        <div role="status" aria-label={t("Loading…")}>
          <Skeleton active paragraph={{ rows: 3 }} />
        </div>
      ) : null}

      {sessionStatus === "anonymous" ? (
        <div className="space-y-2">
          <p className="text-sm text-[var(--muted-foreground)]">
            {t("Sign in to see the learning paths you follow.")}
          </p>
          <Button type="primary" size="small" href={signInHref("/learn/paths")}>
            {t("Sign in")}
          </Button>
        </div>
      ) : null}

      {sessionStatus === "signed-in" && status === "error" ? (
        <p role="alert" className="text-sm text-[var(--destructive)]">
          {error}{" "}
          <Button type="link" size="small" className="!px-1" onClick={() => setAttempt(value => value + 1)}>
            {t("Retry")}
          </Button>
        </p>
      ) : null}

      {sessionStatus === "signed-in" && status === "ready" && !hasEntries ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-[var(--border)] px-4 py-3 text-sm">
          <span className="text-[var(--muted-foreground)]">
            {t("You are not following any learning paths yet.")}
          </span>
          <Link
            href="/discover?kind=path"
            className="ml-auto font-medium text-[var(--primary)] hover:underline"
          >
            {t("Browse learning paths")}
          </Link>
        </div>
      ) : null}

      {sessionStatus === "signed-in" && status === "ready" && hasEntries ? (
        <>
          <ul className="space-y-4">
            {entries.map(entry => {
              const listingId = linkedByPath.get(entry.path.id);
              const percent = Math.round(entry.progress.percent);
              return (
                <li key={entry.path.id} className="space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--foreground)]">
                      {listingId ? (
                        <Link href={pathPath(listingId)} className="hover:underline">
                          {entry.path.title}
                        </Link>
                      ) : (
                        entry.path.title
                      )}
                    </h3>
                    <span className="text-xs text-[var(--muted-foreground)]">
                      {t("{{done}} of {{total}} courses", {
                        done: entry.progress.courses_done,
                        total: entry.progress.courses_total,
                      })}
                    </span>
                  </div>
                  {entry.progress.courses_total > 0 ? (
                    <>
                      <Progress percent={percent} showInfo={false} size="small" />
                      <p className="text-xs text-[var(--muted-foreground)]">
                        {t("{{percent}}% complete", { percent })}
                      </p>
                    </>
                  ) : null}
                  {entry.path.description ? (
                    <p className="text-xs text-[var(--muted-foreground)]">{entry.path.description}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {nextCursor ? (
            <div className="mt-4">
              <Button size="small" loading={loadingMore} onClick={() => void loadMore(nextCursor)}>
                {t("Load more")}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}
