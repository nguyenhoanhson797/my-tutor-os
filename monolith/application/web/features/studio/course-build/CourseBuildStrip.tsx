"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { platformFetch } from "@/shared/api/platform";
import { useOptionalAgentActivity } from "@/shared/agent-activity/AgentActivityProvider";
import { buildProgressPercent, isBuildTerminal, type CourseBuildState } from "@/shared/course-build/buildEvents";
import { useCourseBuild } from "@/shared/course-build/useCourseBuild";
import { Button } from "@/shared/ui";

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

export type CourseBuildPillKind = "queued" | "running" | "failed" | "done" | "cancelled";

export interface CourseBuildPillState {
  kind: CourseBuildPillKind;
  /** `buildProgressPercent` over the folded `course_build.*` events: done lessons over the plan. */
  percent: number;
  failedCount: number;
}

/**
 * The pill's state from the build fold (memo §7). A terminal build with failed lessons reads as
 * the danger failed pill even when its event status is `done` (a partial build): the failures
 * are the headline, and the drawer tree still shows every lesson beside them.
 */
export function courseBuildPillState(state: CourseBuildState): CourseBuildPillState {
  const percent = buildProgressPercent(state);
  if ((isBuildTerminal(state.status) && state.failedCount > 0) || state.status === "failed") {
    return { kind: "failed", percent, failedCount: state.failedCount };
  }
  if (state.status === "done") return { kind: "done", percent, failedCount: state.failedCount };
  if (state.status === "cancelled") return { kind: "cancelled", percent, failedCount: state.failedCount };
  if (state.status === "running") return { kind: "running", percent, failedCount: state.failedCount };
  return { kind: "queued", percent, failedCount: state.failedCount };
}

const PILL_CLASS =
  "relative h-7 min-h-11 shrink-0 overflow-hidden rounded-chip px-2.5 text-xs sm:min-h-7";

/**
 * The course builder's build status (item 79 follow-up, item 262): a small percent pill in place
 * of the old progress bar and its in-place expansion. The pill follows the course's latest build
 * and renders nothing when the course has never been built.
 *
 * One source for the percent and the drawer: this reads the same `course_build.*` task events
 * the activity drawer loads (`GET /agent/tasks/{id}/events`, folded by `reduceCourseBuild`
 * through `useCourseBuild`), so `buildProgressPercent` here and the drawer's lesson rows cannot
 * disagree. A cold pill (no events yet) reads Queued. Clicking the pill opens the drawer
 * pre-filtered to this build run (`scope: "task"`, mode/preset `build`); there is no detailed
 * expansion in the builder any more. Cancel and retry stay on the chat proposal card's panel,
 * which still mounts `BuildingCoursePanel`.
 */
export function CourseBuildStrip({ courseId, onLessonCommitted }: CourseBuildStripProps) {
  const { t } = useTranslation();
  const activity = useOptionalAgentActivity();
  const [taskId, setTaskId] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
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

  // A retry started elsewhere (the chat panel) is a new task: follow it, with no expansion to open.
  const onTaskChange = useCallback((next: string) => {
    setTaskId(next);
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

  const pill = courseBuildPillState(state);
  const percentText = t("{{percent}}%", { percent: pill.percent });
  const failedText = pill.failedCount > 0 ? t("{{count}} failed", { count: pill.failedCount }) : t("Failed");
  const stateText =
    pill.kind === "queued"
      ? t("Queued")
      : pill.kind === "running"
        ? t("Building")
        : pill.kind === "done"
          ? t("Built")
          : pill.kind === "cancelled"
            ? t("Cancelled")
            : failedText;
  const variant =
    pill.kind === "running" || pill.kind === "done"
      ? "soft"
      : pill.kind === "failed"
        ? "danger-soft"
        : "secondary";
  const toneClass =
    pill.kind === "done"
      ? "border-transparent bg-success-surface text-success-foreground shadow-none hover:bg-success-surface"
      : pill.kind === "failed"
        ? "border-transparent bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)] shadow-none hover:bg-[color:var(--color-danger-soft)]"
        : pill.kind === "queued" || pill.kind === "cancelled"
          ? "border-transparent bg-muted text-muted-foreground shadow-none hover:bg-muted"
          : undefined;
  const drawerOpenForBuild =
    activity?.request?.scope === "task" && activity.request.id === taskId;

  return (
    <section aria-label={t("Course build")} className="flex shrink-0 items-center border-b border-border bg-card px-3 py-1">
      <Button
        variant={variant}
        size="sm"
        className={toneClass ? `${PILL_CLASS} ${toneClass}` : PILL_CLASS}
        disabled={!activity}
        aria-haspopup="dialog"
        aria-expanded={drawerOpenForBuild}
        aria-label={`${t("Open build activity")}: ${stateText}, ${percentText}`}
        onClick={() => activity?.openActivity({ scope: "task", id: taskId, mode: "build", preset: "build" })}
      >
        {pill.kind === "running" ? (
          <>
            <span className="max-sm:hidden">{stateText}</span>
            <span className="tabular-nums">{percentText}</span>
            <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5">
              <span className="block h-full bg-brand" style={{ width: `${pill.percent}%` }} />
            </span>
          </>
        ) : (
          stateText
        )}
      </Button>
    </section>
  );
}
