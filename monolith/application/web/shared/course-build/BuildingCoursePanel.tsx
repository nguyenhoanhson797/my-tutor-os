"use client";

import dynamic from "next/dynamic";
import { useTranslation } from "react-i18next";
import { Bot, Check, CircleAlert, Loader2, Pencil, Sparkles } from "lucide-react";
import { Button, Card, CardHeader, InlineAlert, ProgressBar, StatusChip } from "@/shared/ui";
import type { StatusTone } from "@/shared/ui/StatusChip";
import {
  BUILD_AGENTS,
  buildProgressPercent,
  buildSteps,
  isBuildTerminal,
  planGrid,
  type BuildAgent,
  type BuildLesson,
  type BuildStatus,
  type LessonState,
  type LessonStop,
} from "./buildEvents";
import type { CourseBuildController } from "./useCourseBuild";

// The step summary is not first paint for the panel: its code and strings load on demand, so the
// lazy chunk is not part of the routes that render this panel. The placeholder keeps its height.
const BuildStepsSummary = dynamic(
  () => import("./BuildStepsSummary").then(module => module.BuildStepsSummary),
  {
    ssr: false,
    loading: () => <div className="min-h-24" aria-busy="true" />,
  },
);

const AGENT_LABEL: Record<BuildAgent, string> = {
  orchestrator: "Orchestrator",
  "lesson-writer": "Writer",
  "artifact-author": "Artifact author",
  "quiz-author": "Quiz author",
  "lesson-critic": "Critic",
};

const LESSON_TONE: Record<LessonState, StatusTone> = {
  queued: "neutral",
  writing: "info",
  authoring_quiz: "info",
  reviewing: "info",
  revising: "warning",
  done: "success",
  failed: "danger",
};

const LESSON_LABEL: Record<LessonState, string> = {
  queued: "Queued",
  writing: "Writing",
  authoring_quiz: "Writing quiz",
  reviewing: "Reviewing",
  revising: "Revising",
  done: "Done",
  failed: "Failed",
};

const FAILURE_LABEL: Record<string, string> = {
  review_rejected: "Review rejected it",
  no_content: "No content was written",
  budget_exhausted: "Out of budget for this lesson",
  // Used when the build sent no numbers: the same budget message, named by its limit in the
  // numbers when they are there (see stopMessage).
  tokens_exhausted: "Out of budget for this lesson",
  tool_calls_exhausted: "Out of budget for this lesson",
  timed_out: "Out of budget for this lesson",
  revision_conflict: "The draft changed during the write",
  provider_unavailable: "The model was unavailable",
  not_found: "The course is no longer available",
  forbidden: "You can no longer edit this course",
};

export const BUILD_STATUS_TONE: Record<BuildStatus, StatusTone> = {
  idle: "neutral",
  running: "info",
  done: "success",
  cancelled: "warning",
  failed: "danger",
};

export const BUILD_STATUS_LABEL: Record<BuildStatus, string> = {
  idle: "Queued",
  running: "Building",
  done: "Done",
  cancelled: "Cancelled",
  failed: "Failed",
};

function money(value: number): string {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 3 }).format(value);
}

export interface BuildingCoursePanelProps {
  controller: CourseBuildController;
  /** Where the panel sits: the builder shows the grid, the chat a shorter summary. */
  variant?: "builder" | "chat";
  className?: string;
}

/**
 * "Building your course": the agents, a per-module and per-lesson grid with live status, progress,
 * tokens and cost, and cancel or retry. It renders the controller's state and nothing else.
 */
export function BuildingCoursePanel({ controller, variant = "builder", className }: BuildingCoursePanelProps) {
  const { t } = useTranslation();
  const { state, busy, unavailable, cancel, retry } = controller;
  const terminal = isBuildTerminal(state.status);
  const percent = buildProgressPercent(state);
  const failed = state.failedCount > 0;
  const grid = planGrid(state);
  const built = state.doneCount;
  const progressLabel =
    state.lessonCount <= 0
      ? t("Planning the lessons")
      : state.failedCount > 0
        ? t("{{built}} of {{total}} lessons built, {{failed}} failed", {
            built,
            total: state.lessonCount,
            failed: state.failedCount,
          })
        : t("{{finished}} of {{total}} lessons finished", { finished: built, total: state.lessonCount });
  const steps = buildSteps(state).filter(step => step.reached);

  return (
    <Card className={className} aria-label={t("Building your course")}>
      <div className="flex flex-col gap-4 p-4">
        <CardHeader
          level={2}
          icon={<Sparkles aria-hidden className="size-4 text-brand-text" />}
          title={t("Building your course")}
          action={<StatusChip tone={BUILD_STATUS_TONE[state.status]}>{t(BUILD_STATUS_LABEL[state.status])}</StatusChip>}
        />

        {unavailable ? (
          <InlineAlert tone="warning" appearance="plain">
            {t("Progress is reconnecting. The build keeps running.")}
          </InlineAlert>
        ) : null}

        {state.errorCode ? (
          <InlineAlert tone="danger" title={t("The build could not run")}>
            {t("Nothing was written to the course. Try again in a moment.")}
          </InlineAlert>
        ) : null}

        {steps.length > 0 ? <BuildStepsSummary steps={steps} /> : null}

        <section aria-label={t("Build progress")} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm text-muted-foreground">
            <span>
              {progressLabel}
            </span>
            <span>{t("{{percent}}%", { percent })}</span>
          </div>
          <ProgressBar value={percent} tone={failed ? "warning" : "primary"} label={t("Lessons built")} />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>{t("{{count}} tokens", { count: state.usage.tokens })}</span>
            <span>{t("Cost {{cost}}", { cost: money(state.usage.costUsd) })}</span>
            {state.concurrency > 0 ? (
              <span>{t("{{count}} lessons at a time", { count: state.concurrency })}</span>
            ) : null}
          </div>
        </section>

        <section aria-label={t("Agents")} className="flex flex-col gap-2">
          <h3 className="text-xs font-label uppercase tracking-wide text-muted-foreground">{t("Agents")}</h3>
          <ul className="flex flex-wrap gap-2">
            {BUILD_AGENTS.map(agent => {
              const current = state.agents[agent];
              const lesson = current.lessonId ? state.lessons[current.lessonId] : undefined;
              const working = current.state === "working";
              return (
                <li
                  key={agent}
                  className="flex min-w-0 max-w-full items-center gap-2 rounded-control border border-border px-2.5 py-1.5 text-xs"
                >
                  <AgentIcon agent={agent} working={working} />
                  <span className="font-strong text-foreground">{t(AGENT_LABEL[agent])}</span>
                  <span className="min-w-0 truncate text-muted-foreground">
                    {working
                      ? lesson
                        ? t("Working on {{lesson}}", { lesson: lesson.title || lesson.lessonId })
                        : t("Working")
                      : t("Idle")}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        {variant === "builder" && grid.length > 0 ? (
          <section aria-label={t("Lessons")} className="flex flex-col gap-3">
            {grid.map(module => (
              <div key={module.moduleId} className="flex flex-col gap-1.5">
                <h3 className="text-sm font-strong text-foreground">{module.title || t("Module")}</h3>
                <ul className="flex flex-wrap gap-2">
                  {module.lessons.map(lesson => (
                    <LessonChip key={lesson.lessonId} lesson={lesson} />
                  ))}
                </ul>
              </div>
            ))}
          </section>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          {!terminal && state.status !== "idle" ? (
            <Button variant="secondary" size="sm" onClick={() => void cancel()} disabled={busy}>
              {busy ? t("Cancelling…") : t("Cancel build")}
            </Button>
          ) : null}
          {terminal && (failed || state.status === "cancelled") ? (
            <Button variant="primary" size="sm" onClick={() => void retry()} disabled={busy}>
              {t("Retry failed lessons")}
            </Button>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

function AgentIcon({ agent, working }: { agent: BuildAgent; working: boolean }) {
  const className = working ? "size-3.5 text-brand-text" : "size-3.5 text-muted-foreground";
  if (working) return <Loader2 aria-hidden className={`${className} animate-spin motion-reduce:animate-none`} />;
  if (agent === "lesson-critic") return <Check aria-hidden className={className} />;
  if (agent === "quiz-author") return <Pencil aria-hidden className={className} />;
  if (agent === "orchestrator") return <Bot aria-hidden className={className} />;
  return <Sparkles aria-hidden className={className} />;
}

function LessonChip({ lesson }: { lesson: BuildLesson }) {
  const { t } = useTranslation();
  const label = t(LESSON_LABEL[lesson.state]);
  const reason =
    lesson.state === "failed" && lesson.reason ? stopMessage(lesson.reason, lesson.stop) : null;
  const unreviewed = lesson.state === "done" && !lesson.reviewed ? stopMessage(lesson.stop?.reason ?? "", lesson.stop) : null;
  return (
    <li className="min-w-0 max-w-full">
      <div className="flex max-w-full flex-col gap-0.5 rounded-control border border-border px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          {lesson.state === "failed" ? (
            <CircleAlert aria-hidden className="size-3.5 shrink-0 text-destructive" />
          ) : null}
          <span className="min-w-0 truncate text-xs font-label text-foreground">{lesson.title || lesson.lessonId}</span>
        </div>
        <StatusChip tone={LESSON_TONE[lesson.state]} aria-label={`${lesson.title}: ${label}`}>
          {label}
        </StatusChip>
        {reason ? <span className="text-xs text-destructive">{t(reason.key, reason.values)}</span> : null}
        {unreviewed ? (
          <span className="text-xs text-muted-foreground">
            {t("Not reviewed")}: {t(unreviewed.key, unreviewed.values)}
          </span>
        ) : null}
      </div>
    </li>
  );
}

/**
 * What a stopped lesson says: the number that was hit when the build sent one ("Used 100,000 of
 * 100,000 tokens"), else the reason's fixed label. Pure: the caller translates the key.
 */
export function stopMessage(
  code: string,
  stop: LessonStop | null,
): { key: string; values?: Record<string, string> } {
  const numbers =
    stop && stop.used !== null && stop.limit !== null
      ? { used: formatCount(stop.used), limit: formatCount(stop.limit) }
      : null;
  if (numbers && stop?.scope === "build") {
    return { key: "The build's token budget was used up: {{used}} of {{limit}}", values: numbers };
  }
  if (numbers && code === "tokens_exhausted") {
    return { key: "Used {{used}} of {{limit}} tokens", values: numbers };
  }
  if (numbers && code === "tool_calls_exhausted") {
    return { key: "Used {{used}} of {{limit}} tool calls", values: numbers };
  }
  if (numbers && code === "timed_out") {
    return { key: "Stopped after {{used}} of {{limit}} seconds", values: numbers };
  }
  return { key: FAILURE_LABEL[code] ?? "Failed" };
}

function formatCount(value: number): string {
  return new Intl.NumberFormat(undefined).format(value);
}

