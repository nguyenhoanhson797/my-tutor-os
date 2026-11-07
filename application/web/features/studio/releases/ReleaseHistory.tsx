"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Skeleton, Tag } from "@/shared/ui/antd";
import type { ReleaseSummary } from "@/features/platform/contracts";
import type { CourseContent } from "../draft/applyOps";
import { errorMessage, listReleases, releaseDiff, type ReleaseDiff } from "../api";
import { blockLabel } from "../labels";
import { useStudio } from "../StudioContext";

export function ReleaseHistory() {
  const { t } = useTranslation();
  const { courseId, draft } = useStudio();
  const [releases, setReleases] = useState<ReleaseSummary[]>([]);
  const [diff, setDiff] = useState<ReleaseDiff | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const page = await listReleases(courseId);
      setReleases(page.items);
      setError("");
    } catch (caught) {
      setError(errorMessage(caught, t("Release history could not be loaded.")));
    } finally {
      setLoading(false);
    }
  }, [courseId, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- release request owns this state
    void load();
  }, [load]);

  async function compare() {
    if (releases.length < 2) return;
    const sorted = [...releases].sort((left, right) => left.release_number - right.release_number);
    try {
      setDiff(await releaseDiff(courseId, sorted[sorted.length - 2].id, sorted[sorted.length - 1].id));
    } catch (caught) {
      setError(errorMessage(caught, t("The release comparison could not be loaded.")));
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">{t("Release history")}</h3>
        <Button size="small" disabled={releases.length < 2} onClick={() => void compare()}>
          {t("Compare latest releases")}
        </Button>
      </div>
      {error ? <Alert type="error" showIcon message={error} /> : null}
      {loading ? (
        <Skeleton active paragraph={{ rows: 2 }} />
      ) : releases.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">{t("No releases yet.")}</p>
      ) : (
        <ul className="space-y-1">
          {[...releases]
            .sort((left, right) => right.release_number - left.release_number)
            .map(release => (
              <li
                key={release.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm"
              >
                <Tag color="blue">{t("Release {{number}}", { number: release.release_number })}</Tag>
                <span className="text-[var(--muted-foreground)]">
                  {new Date(release.published_at).toLocaleDateString()}
                </span>
              </li>
            ))}
        </ul>
      )}
      {diff ? (
        <div className="grid gap-2 sm:grid-cols-3">
          <DiffList title={t("Added blocks")} ids={diff.added_block_ids} content={draft.content} />
          <DiffList title={t("Changed blocks")} ids={diff.changed_block_ids} content={draft.content} />
          <DiffList title={t("Removed blocks")} ids={diff.removed_block_ids} content={draft.content} />
        </div>
      ) : null}
    </section>
  );
}

function DiffList({
  title,
  ids,
  content,
}: {
  title: string;
  ids: string[];
  content: CourseContent | null;
}) {
  const { t } = useTranslation();
  return (
    <div className="rounded-lg border border-[var(--border)] p-3">
      <h4 className="text-xs font-semibold text-[var(--foreground)]">{title}</h4>
      {ids.length === 0 ? (
        <p className="text-xs text-[var(--muted-foreground)]">—</p>
      ) : (
        <ul className="mt-1 space-y-0.5 text-xs text-[var(--muted-foreground)]">
          {ids.map((id, index) => (
            <li key={id} className="truncate">
              {blockLabel(content, id, index, t)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
