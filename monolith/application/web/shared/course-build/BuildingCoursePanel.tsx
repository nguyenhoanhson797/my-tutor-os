"use client";

import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Ban, Bot, Check, CheckCircle2, Circle, CircleAlert, Loader2, Pencil, Sparkles } from "lucide-react";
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
  type BuildStep,
  type LessonState,
  type LessonStop,
} from "./buildEvents";
import type { CourseBuildController } from "./useCourseBuild";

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

/** The three steps the landing's "Draft with AI" card shows, in the build's own words. */
const STEP_LABEL: Record<BuildStep["id"], string> = {
  outline: "Outline drafted",
  lessons: "Lessons and quizzes added",
  review: "Review and publish",
};

const STEP_TONE: Record<BuildStep["state"], StatusTone> = {
  done: "success",
  active: "info",
  ready: "warning",
  stopped: "danger",
  pending: "neutral",
};

/**
 * A step's state as the repo already words it: Done / In progress / Ready for your review /
 * Stopped / Not started. The words carry the state, so the summary never relies on the chip's
 * colour alone. The review step says "ready", never "published": a build never publishes.
 */
const STEP_STATE_LABEL: Record<BuildStep["state"], string> = {
  done: "Done",
  active: "In progress",
  ready: "Ready for your review",
  stopped: "Stopped",
  pending: "Not started",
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

        <BuildStepsSummary steps={buildSteps(state)} />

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

/**
 * The three-step summary the landing's "Draft with AI" card promises, derived from this build's
 * state: outline, lessons and quizzes, then review. Step 3 says the draft is ready for the author,
 * never that anything was published. A step the build did not reach is left out entirely, so a
 * cancelled build shows only the work it did.
 */
function BuildStepsSummary({ steps }: { steps: BuildStep[] }) {
  const { t } = useTranslation();
  // The panel can mount twice on one page (the builder strip and a chat card), so the heading id
  // must be unique per instance.
  const headingId = useId();
  const reached = steps.filter(step => step.reached);
  if (reached.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h3 id={headingId} className="text-xs font-label uppercase tracking-wide text-muted-foreground">
        {t("Build steps")}
      </h3>
      <ol aria-label={t("Build steps, each with its status")} className="flex flex-col gap-1.5">
        {reached.map(step => (
          <BuildStepRow key={step.id} step={step} label={t(STEP_LABEL[step.id])} />
        ))}
      </ol>
    </section>
  );
}

function BuildStepRow({ step, label }: { step: BuildStep; label: string }) {
  const { t } = useTranslation();
  const stateLabel = t(STEP_STATE_LABEL[step.state]);
  // The failures are named here, never folded away: the step cannot read complete while any
  // lesson failed, so the summary has to say which ones. The count is a pluralised key; the
  // lesson names are data, like the titles LessonChip already prints.
  const names = step.failed.titles.slice(0, 3).join(", ");
  const more = Math.max(0, step.failed.titles.length - 3);
  return (
    <li className="flex min-w-0 flex-col gap-0.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <StepIcon state={step.state} />
        <span className="min-w-0 flex-1 text-sm text-foreground">{label}</span>
        <StatusChip tone={STEP_TONE[step.state]}>{stateLabel}</StatusChip>
      </div>
      {step.failed.count > 0 && names ? (
        <p className="pl-6 text-xs text-destructive">
          {t("{{count}} failed", { count: step.failed.count })}: {names}
          {more > 0 ? ` ${t("+{{count}} more", { count: more })}` : ""}
        </p>
      ) : null}
      {step.id === "review" && step.state === "ready" ? (
        <p className="pl-6 text-xs text-muted-foreground">{t("The draft is ready for you to review.")}</p>
      ) : null}
    </li>
  );
}

/** A shape per state: done, working, stopped and not started read without colour. */
function StepIcon({ state }: { state: BuildStep["state"] }) {
  const className = "size-4 shrink-0";
  if (state === "done") return <Check aria-hidden className={`${className} text-success`} />;
  if (state === "active") {
    return <Loader2 aria-hidden className={`${className} animate-spin text-brand-text motion-reduce:animate-none`} />;
  }
  if (state === "ready") return <CheckCircle2 aria-hidden className={`${className} text-warning`} />;
  if (state === "stopped") return <Ban aria-hidden className={`${className} text-destructive`} />;
  return <Circle aria-hidden className={`${className} text-muted-foreground`} />;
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

