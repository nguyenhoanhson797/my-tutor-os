"use client";

import { useState, type ReactNode } from "react";
import {
  BookOpen,
  Brain,
  Check,
  ChevronRight,
  Loader2,
  MessageCircleQuestion,
  PenLine,
  Search,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  ChatActivityItem,
  StatusActivity,
  ThinkingActivity,
  ToolActivity,
  ToolKind,
} from "@/shared/chat/activity";
import { countSteps, formatDuration } from "@/shared/chat/activity";
import { cn, VisuallyHidden } from "@/shared/ui";

const KIND_ICONS: Record<ToolKind, typeof BookOpen> = {
  read: BookOpen,
  search: Search,
  skill: Sparkles,
  memory: Brain,
  propose: PenLine,
  mode: SlidersHorizontal,
  ask: MessageCircleQuestion,
  other: Wrench,
};

/**
 * The activity of one agent turn — its tools, reasoning and status lines — with
 * the answer underneath.
 *
 * The same component renders a turn that is streaming and the same turn rebuilt
 * from stored events: rows are keyed by their call/seq, a result settles its
 * call, and nothing is invented when a row has no result. Steps collapse to an
 * "N steps" summary once the turn is over; while it runs they stay open.
 */
export function ChatTimeline({
  items,
  running,
  answer = "",
  renderAnswer,
  className,
}: {
  items: ChatActivityItem[];
  /** True while the turn is still in flight: spinners spin and the steps stay open. */
  running: boolean;
  /** The answer text, appended as it streams. Empty while there is none yet. */
  answer?: string;
  /**
   * Draws the answer instead of the plain text. The chat passes this when A2UI
   * is on, so a fence in the answer becomes a surface; left out, the answer is
   * the text it always was.
   */
  renderAnswer?: (answer: string) => ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  const steps = countSteps(items);
  // While the turn runs the steps stay open; after it, they fold to the
  // summary. A failed row keeps them open so the failure is not hidden behind
  // the count, and an explicit toggle wins.
  const failed = items.some(item => item.type === "tool" && item.status === "failed");
  const [override, setOverride] = useState<boolean | null>(null);
  const expanded = override ?? (running || failed);

  if (!items.length && !answer) return null;

  // Rows without a tool call have no summary to collapse into.
  const showRows = expanded || steps === 0;

  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      {items.length ? (
        <div className="flex flex-col gap-1">
          {steps > 0 ? (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setOverride(!expanded)}
              className="flex w-fit items-center gap-1 rounded-chip px-1 py-0.5 text-micro text-muted-foreground hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight
                size={12}
                aria-hidden
                className={cn("transition-transform", expanded && "rotate-90")}
              />
              <span>{steps === 1 ? t("1 step") : t("{{count}} steps", { count: steps })}</span>
            </button>
          ) : null}
          {showRows ? (
            <ol
              aria-label={t("Agent activity")}
              aria-live="off"
              className="flex min-w-0 flex-col gap-0.5"
            >
              {items.map(item =>
                item.type === "tool" ? (
                  <ToolRow key={item.key} item={item} running={running} />
                ) : item.type === "thinking" ? (
                  <ThinkingRow key={item.key} item={item} />
                ) : (
                  <StatusRow key={item.key} item={item} />
                ),
              )}
            </ol>
          ) : null}
        </div>
      ) : null}
      {answer ? (
        // The answer is the only live region: a new tool row must not interrupt
        // a screen reader reading the reply.
        <div aria-live="polite" className="min-w-0 whitespace-pre-wrap break-words">
          {renderAnswer ? renderAnswer(answer) : answer}
        </div>
      ) : null}
    </div>
  );
}

function ToolRow({ item, running }: { item: ToolActivity; running: boolean }) {
  const { t } = useTranslation();
  const Icon = KIND_ICONS[item.kind];
  const pending = item.status === "running" && running;
  const settled = item.status !== "running";
  const duration = formatDuration(item.durationMs);

  return (
    <li
      className="flex min-h-control-sm min-w-0 items-start gap-2 px-1 py-0.5 text-xs"
      title={settled ? item.args || undefined : undefined}
    >
      <Icon size={13} aria-hidden className="mt-0.5 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-foreground">{item.label}</span>
        {/* One fixed-height detail line: the args while it runs, the outcome
            after. The row never changes height when the result lands. */}
        <span className="flex h-4 min-w-0 items-center text-micro">
          {settled && item.summary ? (
            <span
              className={cn(
                "min-w-0 truncate",
                item.status === "failed" ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {item.summary}
              {duration ? ` · ${duration}` : null}
            </span>
          ) : item.args ? (
            <span className="min-w-0 truncate font-mono text-muted-foreground">{item.args}</span>
          ) : null}
        </span>
      </div>
      {pending ? (
        <Loader2 size={12} aria-hidden className="mt-0.5 shrink-0 animate-spin text-muted-foreground" />
      ) : settled ? (
        item.status === "ok" ? (
          <Check size={12} aria-hidden className="mt-0.5 shrink-0 text-success" />
        ) : (
          <X size={12} aria-hidden className="mt-0.5 shrink-0 text-destructive" />
        )
      ) : (
        // The turn ended without a result for this call: no spinner, no claim.
        <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-border" />
      )}
      <VisuallyHidden>
        {pending ? t("Running") : settled ? (item.status === "ok" ? t("Done") : t("Failed")) : t("No result")}
      </VisuallyHidden>
    </li>
  );
}

function ThinkingRow({ item }: { item: ThinkingActivity }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <li className="min-w-0 px-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}
        className="flex w-fit items-center gap-1 rounded-chip py-0.5 text-micro text-muted-foreground hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight size={12} aria-hidden className={cn("transition-transform", open && "rotate-90")} />
        <Brain size={12} aria-hidden />
        <span>{t("Thinking...")}</span>
      </button>
      {open ? (
        <p className="mt-0.5 whitespace-pre-wrap break-words pl-6 text-micro italic text-muted-foreground">
          {item.text}
        </p>
      ) : null}
    </li>
  );
}

function StatusRow({ item }: { item: StatusActivity }) {
  return (
    <li className="min-w-0 px-1 py-0.5 text-micro text-muted-foreground">{item.text || item.code}</li>
  );
}
