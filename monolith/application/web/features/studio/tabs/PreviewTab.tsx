"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ListTree } from "lucide-react";
import { Alert, Skeleton } from "@/shared/ui/antd";
import {
  Button,
  EmptyState,
  cn,
  type LessonOutlineModule,
} from "@/shared/ui";
import { projectLearnerBlocks, type AssetView, type LearnerBlock } from "@/shared/contracts/platform";
import { LessonFrame } from "@/shared/lesson/LessonFrame";
import { useLessonLayout } from "@/shared/lesson/LessonLayoutContext";
import { LessonOutlinePanel } from "@/shared/lesson/LessonOutlinePanel";
import { LessonBeam, LessonPreviewBlocks, LessonSheet } from "@/shared/lesson/lessonReading";
import { errorMessage, listMyAssets, previewDraft, type StudioPreview } from "../api";
import { isQuiz } from "../model";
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

/**
 * The preview's outline body. It is the learner player's outline panel with a
 * picker instead of links: the same header, padding and rows. Selecting a
 * lesson closes the phone drawer; the desktop column stays open.
 */
function PreviewOutline({
  modules,
  selectedLessonId,
  onSelectLesson,
}: {
  modules: LessonOutlineModule[];
  selectedLessonId: string | null;
  onSelectLesson: (lessonId: string) => void;
}) {
  const { toggleOutline, outlineDrawer } = useLessonLayout();
  return (
    <LessonOutlinePanel
      modules={modules}
      selectedLessonId={selectedLessonId}
      onClose={toggleOutline}
      onSelectLesson={lessonId => {
        onSelectLesson(lessonId);
        if (outlineDrawer) toggleOutline();
      }}
    />
  );
}

/**
 * Below 1024px the shared frame keeps the outline as an overlay drawer, exactly
 * as on the learner route. The learner opens it from the player bar's overflow;
 * the preview has no second bar, so this one button is its opener.
 */
function PreviewOutlineOpener() {
  const { t } = useTranslation();
  const { toggleOutline } = useLessonLayout();
  return (
    <div className="mb-4 lg:hidden">
      <Button
        variant="outline"
        className="min-h-10"
        icon={<ListTree className="h-4 w-4" aria-hidden="true" />}
        onClick={event => {
          // The drawer returns focus here when it closes.
          event.currentTarget.focus();
          toggleOutline();
        }}
      >
        {t("Course outline")}
      </Button>
    </div>
  );
}

export function PreviewTab() {
  const { t } = useTranslation();
  const { courseId, selectLesson: selectWorkspaceLesson } = useStudio();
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

  const outline = useMemo<LessonOutlineModule[]>(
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
    // Keep the studio bar's module/lesson breadcrumb on the lesson being read.
    selectWorkspaceLesson(next);
  };

  return (
    <LessonFrame
      contentAs="div"
      outline={
        hasLessons ? (
          <PreviewOutline
            modules={outline}
            selectedLessonId={lesson?.id ?? null}
            onSelectLesson={selectLesson}
          />
        ) : undefined
      }
    >
      <LessonBeam>
        {hasLessons ? <PreviewOutlineOpener /> : null}
        <CourseDescription description={preview.description} className="mb-4" />
        {lesson ? (
          <article className="min-w-0">
            <LessonSheet>
              <h3 className="text-xl font-strong text-foreground">{lesson.title}</h3>
              {blocks.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("This lesson has no learner-visible content yet.")}
                </p>
              ) : (
                <LessonPreviewBlocks blocks={blocks} assets={assets} />
              )}
            </LessonSheet>
          </article>
        ) : (
          <LessonSheet>
            <EmptyState compact title={t("Add a lesson to preview it.")} action={builderLink} />
          </LessonSheet>
        )}
      </LessonBeam>
    </LessonFrame>
  );
}
