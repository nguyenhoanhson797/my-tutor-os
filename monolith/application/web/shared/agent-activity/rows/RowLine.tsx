"use client";

/**
 * The one line every row kind draws: indent, kind label, clock, title and a meta
 * column. The kind components below it only decide the label, the title text and
 * the meta; they never redraw the line, which is what keeps a sub-agent's rows
 * looking exactly like the master's (memo §3).
 */

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/shared/ui/styles";
import { formatClock, formatDuration, type ActivityRow } from "../model";

/**
 * 16 px per depth, capped at 4 (memo §3), written as literal classes so Tailwind
 * sees them and `cn` merges them with the caller's own padding.
 */
const INDENT = ["pl-2", "pl-6", "pl-10", "pl-14", "pl-14"] as const;

const CHIP_TONE: Record<string, string> = {
  run: "bg-muted text-muted-foreground",
  message: "bg-muted text-muted-foreground",
  input: "bg-violet-surface text-violet-soft-foreground",
  tool: "bg-teal-surface text-teal-soft-foreground",
  proposal: "bg-info-surface text-info-foreground",
  "build.lesson": "bg-warning-surface text-warning-foreground",
  subagent: "bg-surface-muted text-foreground",
  model: "bg-info-surface text-info-foreground",
};

export interface RowLineProps {
  row: ActivityRow;
  label: string;
  title: string;
  meta?: ReactNode;
  selected: boolean;
  locale: string;
  /** Group rows are expandable; a plain row is not. */
  expandable?: boolean;
  expanded?: boolean;
  onSelect: () => void;
}

export type RowKindProps = Omit<RowLineProps, "label" | "title" | "meta">;

export function RowLine({
  row,
  label,
  title,
  meta,
  selected,
  locale,
  expandable,
  expanded,
  onSelect,
}: RowLineProps) {
  return (
    <button
      type="button"
      role="treeitem"
      aria-level={Math.min(row.depth, 4) + 2}
      aria-selected={selected}
      aria-current={selected ? "true" : undefined}
      aria-expanded={expandable ? Boolean(expanded) : undefined}
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-2 rounded-control py-1 pr-2 text-left transition-colors",
        "min-h-control-lg lg:min-h-control",
        INDENT[Math.min(row.depth, 4)],
        selected ? "bg-brand-soft text-brand-soft-foreground" : "text-foreground hover:bg-muted",
        row.depth > 4 && "border-l border-dashed border-border",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "shrink-0 rounded-chip px-1.5 py-0.5 text-size-micro uppercase tracking-wide",
          CHIP_TONE[row.kind] ?? CHIP_TONE.message,
        )}
      >
        {label}
      </span>
      <span className="w-14 shrink-0 text-size-micro tabular-nums text-muted-foreground">
        {formatClock(row.at, locale)}
      </span>
      <span className="min-w-0 flex-1 truncate text-size-sm">{title}</span>
      {meta ? <span className="shrink-0 text-size-micro text-muted-foreground">{meta}</span> : null}
    </button>
  );
}

/** `ok` / `failed` in their role colours, with the duration when there is one. */
export function RowMeta({ status, durationMs }: { status?: string; durationMs?: number | null }) {
  const { t } = useTranslation("activity");
  const duration = formatDuration(durationMs ?? null);
  return (
    <span className="flex items-center gap-1.5">
      {duration ? <span className="tabular-nums">{duration}</span> : null}
      {status === "failed" ? (
        <span className="text-destructive">{t("Failed")}</span>
      ) : status === "ok" || status === "done" ? (
        <span className="text-success">{t("ok")}</span>
      ) : null}
    </span>
  );
}
