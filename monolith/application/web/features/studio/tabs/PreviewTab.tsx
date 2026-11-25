"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ListTree } from "lucide-react";
import { Alert, Skeleton } from "@/shared/ui/antd";
import { Button, EmptyState, OverlayPanel, cn } from "@/shared/ui";
import { BlockView } from "@/shared/blocks/BlockView";
import { projectLearnerBlocks, type AssetView, type LearnerBlock } from "@/shared/contracts/platform";
import { errorMessage, listMyAssets, previewDraft, type StudioPreview } from "../api";
import { isQuiz } from "../model";
import {
  PreviewOutline,
  type PreviewOutlineModule,
} from "../outline/PreviewOutline";
import { useStudio } from "../StudioContext";

/**
 * The description stays reachable without a second header row: the studio bar
 * already names the course, so the preview only offers the text behind a
 * compact disclosure. `Show details`/`Hide details` are existing copy.
 */
function CourseDescription({
  description,
  className,
}: {
  description: string | null | undefined;
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!description) return null;
  return (
    <section aria-label={t("Description")} className={cn("min-w-0", className)}>
      <p
        className={cn(
          "break-words text-sm text-muted-foreground",
          !open && "line-clamp-1 sm:line-clamp-2",
        )}
      >
        {description}
      </p>
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="-ml-1 mt-1 min-h-10 px-1 sm:min-h-0 sm:px-2"
      >
        {open ? t("Hide details") : t("Show details")}
      </Button>
    </section>
  );
}

export function PreviewTab() {
  const { t } = useTranslation();
  const { courseId, selectLesson: selectWorkspaceLesson } = useStudio();
  const [preview, setPreview] = useState<StudioPreview | null>(null);
  const [assets, setAssets] = useState<Record<string, AssetView>>({});
  const [lessonId, setLessonId] = useState<string | null>(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const draft = await previewDraft(courseId);
      setPreview(draft);
      setError("");
      const first = draft.modules[0]?.lessons[0]?.id ?? null;
      setLessonId(first);
      // The studio bar's breadcrumb reads the workspace selection, so the
      // preview's current lesson has to be that selection.
      selectWorkspaceLesson(first);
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
  }, [courseId, selectWorkspaceLesson, t]);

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

  const outline = useMemo<PreviewOutlineModule[]>(
    () =>
      (preview?.modules ?? []).map(module => ({
        id: module.id,
        title: module.title,
        lessons: module.lessons.map(item => ({
          id: item.id,
          title: item.title,
          assessment:
            item.blocks.length > 0 && item.blocks.every(block => isQuiz(block.type)),
        })),
      })),
    [preview],
  );

  const builderLink = (
    <Button href={`/create/courses/${encodeURIComponent(courseId)}/builder`}>{t("Open builder")}</Button>
  );

  if (loading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (error) return <Alert type="error" showIcon message={error} />;
  if (!preview) return <EmptyState compact title={t("Nothing to preview yet.")} action={builderLink} />;

  const hasLessons = lessons.length > 0;
  const selectLesson = (next: string) => {
    setLessonId(next);
    setOutlineOpen(false);
    // Keep the studio bar's module/lesson breadcrumb on the lesson being read.
    selectWorkspaceLesson(next);
  };

  return (
    <div className="mx-auto w-full max-w-6xl">
      <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start">
        {/* Course identity lives in the studio bar; this column is the outline
            and, below it, the compact description disclosure. */}
        <aside className="min-w-0 space-y-3">
          {hasLessons ? (
            <>
              <div className="hidden rounded-card border border-border bg-card p-panel lg:block">
                <PreviewOutline
                  modules={outline}
                  selectedLessonId={lesson?.id ?? null}
                  onSelectLesson={selectLesson}
                />
              </div>
              <div className="lg:hidden">
                <Button
                  variant="outline"
                  className="min-h-10"
                  icon={<ListTree className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => setOutlineOpen(true)}
                >
                  {t("Course outline")}
                </Button>
              </div>
            </>
          ) : null}
          <CourseDescription description={preview.description} />
        </aside>

        <div className="min-w-0">
          <article className="min-w-0 rounded-card border border-border bg-card p-panel">
            {lesson ? (
              <div className="space-y-4">
                <h3 className="text-xl font-strong text-foreground">{lesson.title}</h3>
                {blocks.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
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
              <EmptyState compact title={t("Add a lesson to preview it.")} action={builderLink} />
            )}
          </article>
        </div>
      </div>

      {hasLessons ? (
        <OverlayPanel
          open={outlineOpen}
          onClose={() => setOutlineOpen(false)}
          title={t("Course outline")}
          placement="bottom"
        >
          <PreviewOutline
            modules={outline}
            selectedLessonId={lesson?.id ?? null}
            onSelectLesson={selectLesson}
            showHeading={false}
          />
        </OverlayPanel>
      ) : null}
    </div>
  );
}
