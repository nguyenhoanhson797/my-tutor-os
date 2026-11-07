"use client";

import Link from "next/link";
import { BookOpen, ChevronRight, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { IconChip } from "@/shared/ui";

import { buildTodayRows, type TodayRowModel } from "./dashboard-model";
import { PanelEmpty, PanelError, PanelLoading, HomePanel } from "./panel";
import type { LessonIndex, PanelState, PlanTodayItem } from "./types";

const startClass =
  "inline-flex h-8 min-w-16 shrink-0 items-center justify-center rounded-control bg-success px-3 text-sm font-semibold text-[color:var(--color-success-foreground)] transition hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const startReviewClass =
  "inline-flex h-8 min-w-16 shrink-0 items-center justify-center rounded-control border border-border bg-card px-3 text-sm font-medium text-foreground transition hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function TodayPlanList({
  state,
  lessonIndex,
  suggestedRows = [],
}: {
  state: PanelState<PlanTodayItem[]>;
  lessonIndex: LessonIndex;
  /** Real next lessons, shown only when the learner has nothing scheduled. */
  suggestedRows?: TodayRowModel[];
}) {
  const { t } = useTranslation();
  const planned = state.status === "ready" ? buildTodayRows(state.data, lessonIndex) : [];
  const rows = planned.length > 0 ? planned : suggestedRows;

  return (
    <HomePanel
      title={t("Your learning today")}
      icon={<BookOpen size={17} />}
      iconTone="info"
      extra={
        <Link
          href="/learn/planner"
          className="inline-flex items-center gap-1 text-sm font-medium text-brand-text hover:underline"
        >
          {t("View full plan")}
          <ChevronRight size={15} aria-hidden="true" />
        </Link>
      }
    >
      {state.status === "loading" ? <PanelLoading /> : null}
      {state.status === "error" ? <PanelError message={t("Your plan could not be loaded.")} /> : null}
      {state.status === "ready" && rows.length === 0 ? (
        <PanelEmpty message={t("Nothing planned for today.")} />
      ) : null}
      {planned.length === 0 && suggestedRows.length > 0 ? (
        <p className="-mt-1 mb-3 text-xs text-muted-foreground">
          {t("Suggested from your courses.")}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <ul className="space-y-2.5">
          {rows.map(row => {
            const review = row.kind === "review";
            return (
              <li
                key={row.key}
                className={`flex items-center gap-3 rounded-control px-3 py-3 ${
                  review ? "bg-violet-surface" : "bg-secondary"
                }`}
              >
                <IconChip tone={review ? "violet" : "info"} size="md" className="bg-card">
                  {review ? <RotateCcw size={18} /> : <BookOpen size={18} />}
                </IconChip>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">{row.title}</p>
                  {row.context ? (
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">{row.context}</p>
                  ) : review ? (
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">{t("Review")}</p>
                  ) : null}
                </div>
                {row.minutes !== null ? (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {t("{{count}} min", { count: row.minutes })}
                  </span>
                ) : null}
                <Link href={row.href} className={review ? startReviewClass : startClass}>
                  {t("Start")}
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </HomePanel>
  );
}
