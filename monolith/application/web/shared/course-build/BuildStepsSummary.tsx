"use client";

import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Ban, Check, CheckCircle2, Circle, Loader2 } from "lucide-react";
import { StatusChip } from "@/shared/ui";
import type { StatusTone } from "@/shared/ui/StatusChip";
import type { BuildStep } from "./buildEvents";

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

/**
 * The three-step summary the landing's "Draft with AI" card promises, derived from this build's
 * state: outline, lessons and quizzes, then review. Step 3 says the draft is ready for the author,
 * never that anything was published. The caller passes only the steps the build reached, so a
 * cancelled build shows only the work it did.
 */
export function BuildStepsSummary({ steps }: { steps: BuildStep[] }) {
  const { t } = useTranslation();
  // The panel can mount twice on one page (the builder strip and a chat card), so the heading id
  // must be unique per instance.
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h3 id={headingId} className="text-xs font-label uppercase tracking-wide text-muted-foreground">
        {t("Build steps")}
      </h3>
      <ol aria-label={t("Build steps, each with its status")} className="flex flex-col gap-1.5">
        {steps.map(step => (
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
