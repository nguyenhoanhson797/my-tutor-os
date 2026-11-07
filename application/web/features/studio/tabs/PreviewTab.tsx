"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Empty, Select, Skeleton, Tag } from "@/shared/ui/antd";
import { BlockView } from "@/shared/blocks/BlockView";
import { projectLearnerBlocks, type AssetView, type LearnerBlock } from "@/features/platform/contracts";
import { errorMessage, listMyAssets, previewDraft, type StudioPreview } from "../api";
import { useStudio } from "../StudioContext";

export function PreviewTab() {
  const { t } = useTranslation();
  const { courseId } = useStudio();
  const [preview, setPreview] = useState<StudioPreview | null>(null);
  const [assets, setAssets] = useState<Record<string, AssetView>>({});
  const [lessonId, setLessonId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const draft = await previewDraft(courseId);
      setPreview(draft);
      setError("");
      setLessonId(draft.modules[0]?.lessons[0]?.id ?? null);
      // Assets are the author's own uploads, so they are listed unscoped (an upload
      // has no parent until a course PATCH binds it) and across every page.
      const items = await listMyAssets().catch(() => []);
      const map: Record<string, AssetView> = {};
      for (const asset of items) {
        if (asset.status === "approved" && asset.url) {
          map[asset.id] = {
            id: asset.id,
            url: asset.url,
            mime_type: asset.mime_type,
            size_bytes: asset.size_bytes,
            expires_at: asset.expires_at,
          };
        }
      }
      setAssets(map);
    } catch (caught) {
      setError(errorMessage(caught, t("The course preview could not be loaded.")));
    } finally {
      setLoading(false);
    }
  }, [courseId, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- preview request owns this state
    void load();
  }, [load]);

  const lessons = useMemo(
    () => preview?.modules.flatMap(module => module.lessons) ?? [],
    [preview],
  );
  const lesson = lessons.find(item => item.id === lessonId) ?? lessons[0] ?? null;
  const blocks = lesson ? (projectLearnerBlocks(lesson.blocks) as LearnerBlock[]) : [];

  if (loading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (error) return <Alert type="error" showIcon message={error} />;
  if (!preview) return <Empty description={t("Nothing to preview yet.")} />;

  return (
    <article className="mx-auto max-w-3xl space-y-4 rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
      <header>
        <Tag color="blue">{t("Draft preview")}</Tag>
        <h2 className="mt-2 text-2xl font-semibold text-[var(--foreground)]">{preview.title}</h2>
        {preview.description ? (
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">{preview.description}</p>
        ) : null}
      </header>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">{t("Lesson")}</span>
        <Select
          aria-label={t("Lesson")}
          className="w-full sm:w-80"
          value={lesson?.id}
          onChange={setLessonId}
          options={lessons.map(item => ({ value: item.id, label: item.title }))}
        />
      </label>
      {lesson ? (
        <div className="space-y-4">
          <h3 className="text-xl font-semibold text-[var(--foreground)]">{lesson.title}</h3>
          {blocks.length === 0 ? (
            <p className="text-sm text-[var(--muted-foreground)]">
              {t("This lesson has no learner-visible content yet.")}
            </p>
          ) : (
            blocks.map(block => (
              <div key={block.id}>
                <BlockView block={block} mode="preview" assetRefs={assets} />
              </div>
            ))
          )}
        </div>
      ) : (
        <Empty description={t("Add a lesson to preview it.")} />
      )}
    </article>
  );
}
