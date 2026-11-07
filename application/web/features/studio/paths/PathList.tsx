"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, Empty, Popconfirm, Skeleton } from "@/shared/ui/antd";
import { Badge, IconChip } from "@/shared/ui";
import { Plus, Route, Trash2 } from "lucide-react";

import { PlatformApiError } from "@/features/platform/api";

import { errorMessage } from "../api";
import {
  deletePath,
  listMyListings,
  listPaths,
  livePathListing,
  type PathListingView,
  type PathSummary,
} from "./api";
import { CreatePathDialog, visibilityLabel } from "./CreatePathDialog";

function courseCountLabel(count: number, t: (key: string, options?: Record<string, unknown>) => string): string {
  return count === 1 ? t("1 course") : t("{{count}} courses", { count });
}

export function PathList() {
  const { t } = useTranslation();
  const [paths, setPaths] = useState<PathSummary[]>([]);
  const [listings, setListings] = useState<PathListingView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const page = await listPaths();
      // Listing state is advisory for the cards; a failed read leaves the
      // paths visible without their marketplace marker.
      const mine = await listMyListings().catch(() => ({ items: [], next_cursor: null }));
      setPaths(page.items);
      setListings(mine.items);
    } catch (caught) {
      setError(errorMessage(caught, t("Your paths could not be loaded.")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the fetch is the external system this state mirrors
    void load();
  }, [load]);

  async function remove(path: PathSummary) {
    setDeletingId(path.id);
    setDeleteError("");
    try {
      await deletePath(path.id);
      await load();
    } catch (caught) {
      if (caught instanceof PlatformApiError && caught.status === 409) {
        setDeleteError(
          t("A path with a marketplace listing cannot be deleted. Take down the listing first."),
        );
      } else {
        setDeleteError(errorMessage(caught, t("The path could not be deleted.")));
      }
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="mx-auto w-full max-w-6xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[32px] font-extrabold tracking-tight text-foreground">
            {t("Paths")}
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            {t("Order your published courses into a learning path and share it as one route.")}
          </p>
        </div>
        <Button
          type="primary"
          icon={<Plus className="h-4 w-4" aria-hidden="true" />}
          onClick={() => setCreating(true)}
        >
          {t("Create path")}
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

      {deleteError ? (
        <Alert type="error" showIcon message={deleteError} onClose={() => setDeleteError("")} />
      ) : null}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map(key => (
            <Card key={key}>
              <Skeleton active paragraph={{ rows: 2 }} />
            </Card>
          ))}
        </div>
      ) : paths.length === 0 && !error ? (
        <Empty
          description={t("No paths yet. Create a path to order your courses.")}
          image={Empty.PRESENTED_IMAGE_SIMPLE}
        >
          <Button type="primary" onClick={() => setCreating(true)}>
            {t("Create path")}
          </Button>
        </Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {paths.map(path => {
            const listed = livePathListing(listings, path.id) !== null;
            return (
              <Card key={path.id} className="flex h-full flex-col justify-between">
                <Link
                  href={`/create/paths/${path.id}`}
                  className="group block rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
                >
                  <div className="flex items-start gap-3">
                    <IconChip tone="info" size="sm">
                      <Route size={16} aria-hidden="true" />
                    </IconChip>
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate text-base font-semibold text-foreground group-hover:text-primary">
                        {path.title}
                      </h2>
                      <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                        {path.description || t("No description yet.")}
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-1.5">
                    <Badge tone="neutral">{courseCountLabel(path.item_count, t)}</Badge>
                    <Badge tone="neutral">{visibilityLabel(path.visibility, t)}</Badge>
                    {listed ? <Badge tone="info">{t("Listed")}</Badge> : null}
                  </div>
                </Link>
                <div className="mt-4 flex justify-end">
                  <Popconfirm
                    title={t("Delete this path?")}
                    description={t("Followers keep their progress; the path is gone for everyone.")}
                    okText={t("Delete")}
                    cancelText={t("Cancel")}
                    onConfirm={() => void remove(path)}
                  >
                    <Button
                      size="small"
                      type="text"
                      danger
                      loading={deletingId === path.id}
                      aria-label={t("Delete path {{title}}", { title: path.title })}
                      icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                    />
                  </Popconfirm>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <CreatePathDialog open={creating} onCancel={() => setCreating(false)} />
    </section>
  );
}
