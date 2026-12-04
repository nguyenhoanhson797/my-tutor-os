"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp } from "lucide-react";
import { platformFetch } from "@/shared/api/platform";
import { BuildingCoursePanel, BUILD_STATUS_LABEL, BUILD_STATUS_TONE } from "@/shared/course-build/BuildingCoursePanel";
import { buildProgressPercent } from "@/shared/course-build/buildEvents";
import { useCourseBuild } from "@/shared/course-build/useCourseBuild";
import { Button, ProgressBar, StatusChip } from "@/shared/ui";

interface LatestBuild {
  build: { id: string; state?: string } | null;
}

export interface CourseBuildStripProps {
  courseId: string;
  /**
   * Called when the build commits a lesson, so the draft shows the blocks it filled.
   * It must pull the draft in place: remounting the editor would drop local edits.
   */
  onLessonCommitted?: () => void;
}

/**
 * The course builder's build status: one line (status, progress, a details toggle) that expands
 * into the full "Building your course" panel. It follows the course's latest build and renders
 * nothing when the course has never been built.
 */
export function CourseBuildStrip({ courseId, onLessonCommitted }: CourseBuildStripProps) {
  const { t } = useTranslation();
  const [taskId, setTaskId] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [open, setOpen] = useState(false);
  // How many lessons the log showed committed at the last read. The first read
  // reconciles the draft once; after that only a new commit is a reason to pull.
  const seenDone = useRef<number | null>(null);

  useEffect(() => {
    let live = true;
    platformFetch<LatestBuild>(`/agent/courses/${encodeURIComponent(courseId)}/build`)
      .then(result => {
        if (!live) return;
        setTaskId(result?.build?.id ?? null);
      })
      .catch(() => {
        if (live) setTaskId(null);
      })
      .finally(() => {
        if (live) setChecked(true);
      });
    return () => {
      live = false;
    };
  }, [courseId]);

  const onTaskChange = useCallback((next: string) => {
    setTaskId(next);
    setOpen(true);
  }, []);

  const controller = useCourseBuild(courseId, taskId, onTaskChange);
  const { state } = controller;
  const doneCount = Object.values(state.lessons).filter(lesson => lesson.state === "done").length;

  useEffect(() => {
    if (!checked || !taskId || !controller.loaded) return;
    const previous = seenDone.current;
    seenDone.current = doneCount;
    // Reconcile on the first read too: the draft was requested before this log
    // was, so a lesson that committed in between would otherwise stay missing
    // until the next one lands. Later reads only pull when the count grew.
    if (previous === null || doneCount > previous) onLessonCommitted?.();
  }, [checked, controller.loaded, doneCount, onLessonCommitted, taskId]);

  if (!checked || !taskId) return null;

  const percent = buildProgressPercent(state);

  return (
    <section aria-label={t("Course build")} className="flex shrink-0 flex-col gap-1 border-b border-border bg-card px-3 py-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <StatusChip tone={BUILD_STATUS_TONE[state.status]}>{t(BUILD_STATUS_LABEL[state.status])}</StatusChip>
        <span className="min-w-0 text-xs text-muted-foreground">
          {state.lessonCount > 0
            ? state.failedCount > 0
              ? t("{{built}} of {{total}} lessons built, {{failed}} failed", {
                  built: state.doneCount,
                  total: state.lessonCount,
                  failed: state.failedCount,
                })
              : t("{{finished}} of {{total}} lessons finished", {
                  finished: state.doneCount,
                  total: state.lessonCount,
                })
            : t("Planning the lessons")}
        </span>
        <div className="min-w-32 flex-1">
          <ProgressBar value={percent} label={t("Lessons built")} size="sm" />
        </div>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          onClick={() => setOpen(value => !value)}
          icon={open ? <ChevronUp aria-hidden className="size-4" /> : <ChevronDown aria-hidden className="size-4" />}
        >
          {open ? t("Hide details") : t("Show details")}
        </Button>
      </div>
      {open ? (
        <div className="max-h-[60vh] overflow-y-auto">
          <BuildingCoursePanel controller={controller} variant="builder" />
        </div>
      ) : null}
    </section>
  );
}
