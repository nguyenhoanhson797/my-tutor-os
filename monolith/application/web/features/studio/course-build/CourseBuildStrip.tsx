"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp } from "lucide-react";
import { platformFetch } from "@/shared/api/platform";
import { Button, ProgressBar, StatusChip } from "@/shared/ui";
import { BuildingCoursePanel } from "./BuildingCoursePanel";
import { buildProgressPercent, type BuildStatus } from "./buildEvents";
import { useCourseBuild } from "./useCourseBuild";

interface LatestBuild {
  build: { id: string; state?: string } | null;
}

const STATUS_TONE: Record<BuildStatus, "neutral" | "info" | "success" | "warning" | "danger"> = {
  idle: "neutral",
  running: "info",
  done: "success",
  cancelled: "warning",
  failed: "danger",
};

const STATUS_LABEL: Record<BuildStatus, string> = {
  idle: "Queued",
  running: "Building",
  done: "Done",
  cancelled: "Cancelled",
  failed: "Failed",
};

export interface CourseBuildStripProps {
  courseId: string;
  /** Called once when the build reaches done, so the draft shows the lessons it filled. */
  onFinished?: () => void;
}

/**
 * The course builder's build status: one line (status, progress, a details toggle) that expands
 * into the full "Building your course" panel. It follows the course's latest build and renders
 * nothing when the course has never been built.
 */
export function CourseBuildStrip({ courseId, onFinished }: CourseBuildStripProps) {
  const { t } = useTranslation();
  const [taskId, setTaskId] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [open, setOpen] = useState(false);
  const notified = useRef<string | null>(null);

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

  useEffect(() => {
    if (state.status !== "done" || !taskId) return;
    if (notified.current === taskId) return;
    notified.current = taskId;
    onFinished?.();
  }, [onFinished, state.status, taskId]);

  if (!checked || !taskId) return null;

  const percent = buildProgressPercent(state);

  return (
    <section aria-label={t("Course build")} className="flex shrink-0 flex-col gap-2 border-b border-border bg-card px-4 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <StatusChip tone={STATUS_TONE[state.status]}>{t(STATUS_LABEL[state.status])}</StatusChip>
        <span className="min-w-0 text-xs text-muted-foreground">
          {state.lessonCount > 0
            ? t("{{finished}} of {{total}} lessons finished", {
                finished: state.doneCount + state.failedCount,
                total: state.lessonCount,
              })
            : t("Planning the lessons")}
        </span>
        <div className="min-w-32 flex-1">
          <ProgressBar value={percent} label={t("Lessons finished")} size="sm" />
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
