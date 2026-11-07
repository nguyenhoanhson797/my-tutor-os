"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, Empty, Skeleton } from "@/shared/ui/antd";
import { Badge, IconChip } from "@/shared/ui";
import { BookOpen, Plus } from "lucide-react";
import type { ReleaseSummary } from "@/features/platform/contracts";
import {
  errorMessage,
  listCourses,
  listMyListings,
  listReleases,
  type ListingView,
  type StudioCourse,
} from "./api";
import { CreateCourseDialog } from "./CreateCourseDialog";
import { latestRelease as newestRelease } from "./releases/latest";
import { listingStateLabel } from "./labels";

interface StudioEntry {
  course: StudioCourse;
  latestRelease: ReleaseSummary | null;
  listing: ListingView | null;
}

export interface StudioListProps {
  /** Agent availability gate for "Create with AI" (T4.4 owns the real probe). */
  agentAvailable?: boolean;
}

export function StudioList({ agentAvailable = false }: StudioListProps) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<StudioEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  // The sidebar's Create course action lands here with ?new=1. Open the dialog
  // once and drop the flag, so a reload does not reopen it.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("new") !== "1") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL is the external system this state mirrors
    setCreating(true);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const courses = await listCourses();
      const listings = await listMyListings().catch(() => ({ items: [], next_cursor: null }));
      const byRelease = new Map(listings.items.map(listing => [listing.release_id, listing]));
      const releases = await Promise.allSettled(
        courses.items.map(course => listReleases(course.id)),
      );
      setEntries(
        courses.items.map((course, index) => {
          const result = releases[index];
          const latestRelease =
            result && result.status === "fulfilled"
              ? newestRelease(result.value.items)
              : null;
          return {
            course,
            latestRelease,
            listing: latestRelease ? byRelease.get(latestRelease.id) ?? null : null,
          };
        }),
      );
    } catch (caught) {
      setError(errorMessage(caught, t("Your courses could not be loaded.")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the fetch is the external system this state mirrors
    void load();
  }, [load]);

  return (
    <section className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--foreground)] sm:text-3xl">
            {t("Studio")}
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-[var(--muted-foreground)]">
            {t("Build a course, check every block, and publish a release your learners can rely on.")}
          </p>
        </div>
        <Button
          type="primary"
          icon={<Plus className="h-4 w-4" aria-hidden="true" />}
          onClick={() => setCreating(true)}
        >
          {t("Create course")}
        </Button>
      </header>

      {error ? (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            <Button size="small" onClick={() => void load()}>
              {t("Retry")}
            </Button>
          }
        />
      ) : null}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map(key => (
            <Card key={key}>
              <Skeleton active paragraph={{ rows: 2 }} />
            </Card>
          ))}
        </div>
      ) : entries.length === 0 ? (
        <Empty
          description={t("No courses yet. Create a private draft to begin.")}
          image={Empty.PRESENTED_IMAGE_SIMPLE}
        >
          <Button type="primary" onClick={() => setCreating(true)}>
            {t("Create course")}
          </Button>
        </Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {entries.map(({ course, latestRelease, listing }) => (
            <Link
              key={course.id}
              href={`/create/courses/${course.id}/builder`}
              className="group rounded-card border border-border bg-card p-4 shadow-card transition hover:border-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <div className="flex items-start gap-3">
                <IconChip tone="info" size="sm">
                  <BookOpen size={16} aria-hidden="true" />
                </IconChip>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-base font-semibold text-foreground">
                    {course.title}
                  </h2>
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                    {course.description || t("Private course draft")}
                  </p>
                </div>
              </div>
              {/* Two fixed rows keep the badge rhythm identical on every card;
                  wrapping made one-line and two-line cards sit unevenly. */}
              <div className="mt-4 flex flex-wrap items-center gap-1.5">
                <Badge tone="neutral">{t("Draft")}</Badge>
                {latestRelease ? (
                  <Badge tone="success">{t("Published")}</Badge>
                ) : (
                  <Badge tone="neutral">{t("Unpublished")}</Badge>
                )}
              </div>
              <div className="mt-2 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                {listing ? (
                  <span className="truncate">
                    {t("Listing: {{state}}", { state: listingStateLabel(listing.state, t) })}
                  </span>
                ) : null}
                <span className="ml-auto shrink-0 whitespace-nowrap">
                  {t("{{count}} modules", { count: course.modules.length })}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}

      <CreateCourseDialog
        open={creating}
        agentAvailable={agentAvailable}
        onCancel={() => setCreating(false)}
      />
    </section>
  );
}
