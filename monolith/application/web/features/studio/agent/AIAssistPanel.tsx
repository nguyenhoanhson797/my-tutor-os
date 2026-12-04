"use client";

/**
 * The AI Assist tab body: the author asks for a quiz, the agent drafts it, and the author keeps
 * or discards it. Nothing here edits the course; Keep is the only write path and it goes through
 * the proposal's accept endpoint.
 *
 * Every state is honest and none of them blocks editing. With the agent off the input is
 * disabled and says why; with no lesson selected it says to pick one; a draft that stopped on a
 * budget names the limit; and a pending draft survives a reload by being read back on mount.
 */

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";

import { Button, InlineAlert } from "@/shared/ui";
import { fieldClass } from "@/shared/ui/control-class";

import type { AssistLimit } from "./assistTask";
import { AssistPreview } from "./AssistPreview";
import { useAgentAvailability, useAssistTask, type AssistPhase } from "./useAssistTask";

/** What a stopped draft says about the limit it hit. */
const LIMIT_LABEL: Record<AssistLimit, string> = {
  tokens: "This draft stopped at its token limit",
  cost: "This draft stopped at its cost limit",
  time: "This draft ran out of time",
  calls: "This draft stopped at its step limit",
  budget: "This draft stopped at its budget",
};

export interface AIAssistPanelProps {
  courseId: string;
  lessonId: string | null;
  lessonTitle: string | null;
  /** Pulls the committed draft in place after Keep; the build strip's own sync path. */
  onLessonCommitted?: () => void | Promise<void>;
}

export function AIAssistPanel({
  courseId,
  lessonId,
  lessonTitle,
  onLessonCommitted,
}: AIAssistPanelProps) {
  const { t } = useTranslation();
  const availability = useAgentAvailability();
  const controller = useAssistTask({ courseId, lessonId, onKept: onLessonCommitted });
  const [value, setValue] = useState("");

  const phase: AssistPhase = controller.phase;
  const checking = !availability.checked;
  const offline = availability.checked && !availability.available;
  const noLesson = !lessonId;
  const inputDisabled =
    checking || offline || noLesson || phase === "drafting" || phase === "keeping";
  const lesson = lessonTitle || t("this lesson");

  const chips = useMemo(
    () => [
      t("Draft a quiz for this lesson"),
      t("Add 3 questions on {{lesson}}", { lesson }),
      t("Make a quiz"),
    ],
    [lesson, t],
  );

  function ask(prompt: string) {
    if (inputDisabled) return;
    setValue("");
    void controller.start(prompt);
  }

  function retry() {
    void controller.start(controller.asked ?? "Draft a quiz for this lesson");
  }

  const drafting = phase === "drafting";
  const deciding = (phase === "ready" || phase === "keeping") && controller.proposal !== null;
  const idle = !drafting && !deciding && phase !== "stale" && phase !== "failed" && phase !== "unfinished";
  const disabledReason = offline
    ? availability.message || t("AI assistance is not configured")
    : noLesson
      ? t("Select a lesson to ask the AI builder")
      : null;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <header className="flex items-center gap-1.5">
        <Sparkles size={14} aria-hidden className="text-brand-text" />
        <h2 className="text-sm font-strong text-foreground">{t("AI Assist")}</h2>
      </header>

      {offline ? (
        <div className="flex flex-col gap-1.5">
          <InlineAlert appearance="plain" tone="warning">
            {availability.message || t("AI assistance is not configured")}
          </InlineAlert>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("Build manually: the block library and the canvas work exactly as before.")}
          </p>
        </div>
      ) : null}

      {noLesson && !offline ? (
        <p className="text-sm text-muted-foreground">{t("Select a lesson to ask the AI builder")}</p>
      ) : null}

      {controller.asked ? (
        <p className="max-w-full self-end break-words rounded-control bg-brand-soft px-3 py-1.5 text-sm text-foreground">
          {controller.asked}
        </p>
      ) : null}

      {drafting ? (
        <div className="flex items-center justify-between gap-2">
          <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span
              className="inline-block size-2 animate-pulse rounded-full bg-brand-text"
              aria-hidden
            />
            {t("Drafting…")}
          </p>
          <Button size="sm" variant="ghost" onClick={() => void controller.stop()}>
            {t("Stop")}
          </Button>
        </div>
      ) : null}

      {deciding && controller.proposal ? (
        <AssistPreview
          proposal={controller.proposal}
          blocks={controller.blocks}
          keeping={phase === "keeping"}
          busy={controller.busy}
          onKeep={() => void controller.keep()}
          onDiscard={() => void controller.discard()}
        />
      ) : null}

      {phase === "kept" ? (
        <InlineAlert appearance="plain" tone="success">
          {t("Added to the lesson")}
        </InlineAlert>
      ) : null}

      {phase === "stale" ? (
        <div className="flex flex-col gap-2">
          <InlineAlert appearance="plain" tone="danger">
            {t("This lesson changed while it was drafting. Ask again.")}
          </InlineAlert>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" onClick={() => void controller.askAgain()}>
              {t("Ask again")}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void controller.discard()}>
              {t("Discard")}
            </Button>
          </div>
        </div>
      ) : null}

      {phase === "unfinished" ? (
        <div className="flex flex-col gap-2">
          <InlineAlert appearance="plain" tone="warning">
            {t("That draft did not finish")}
          </InlineAlert>
          <Button size="sm" variant="secondary" className="self-start" onClick={retry}>
            {t("Retry")}
          </Button>
        </div>
      ) : null}

      {phase === "failed" ? (
        <div className="flex flex-col gap-2">
          <InlineAlert appearance="plain" tone="danger">
            {controller.limit
              ? t(LIMIT_LABEL[controller.limit])
              : controller.error || t("That draft did not finish")}
          </InlineAlert>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={retry}>
              {t("Retry")}
            </Button>
            {controller.limit ? (
              <span className="text-xs text-muted-foreground">{t("Ask for fewer questions")}</span>
            ) : null}
          </div>
        </div>
      ) : null}

      {idle || phase === "stale" ? (
        <div className="flex flex-col gap-2">
          {idle && !inputDisabled ? (
            <div className="flex flex-wrap gap-1.5" aria-label={t("Draft a quiz for this lesson")}>
              {chips.map(chip => (
                <button
                  key={chip}
                  type="button"
                  className="rounded-full border border-border px-2.5 py-1 text-xs text-foreground transition hover:border-brand-soft-border hover:bg-brand-soft"
                  onClick={() => ask(chip)}
                >
                  {chip}
                </button>
              ))}
            </div>
          ) : null}
          <label className="flex flex-col gap-1">
            <span className="sr-only">{t("Ask the AI builder")}</span>
            <textarea
              aria-label={t("Ask the AI builder")}
              className={fieldClass("md", "min-h-16 resize-y")}
              placeholder={disabledReason ?? t("Ask for a quiz on this lesson, for example “Add a short quiz on angles”.")}
              value={value}
              disabled={inputDisabled}
              rows={2}
              onChange={event => setValue(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  ask(value);
                }
              }}
            />
          </label>
          <Button
            size="sm"
            className="self-end"
            disabled={inputDisabled || !value.trim()}
            onClick={() => ask(value)}
          >
            {t("Ask")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
