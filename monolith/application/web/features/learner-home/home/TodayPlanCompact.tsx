"use client";

import Link from "next/link";
import { Check, Target } from "lucide-react";
import { useTranslation } from "react-i18next";

import { buildTodayRows, type TodayRowModel } from "../dashboard-model";
import { PanelEmpty, PanelLoading } from "../panel";
import type { LessonIndex, PanelState, PlanTodayItem } from "../types";

function isDoneStatus(status: string): boolean {
  return status === "done" || status === "completed";
}

/**
 * Today's plan as a calm checklist (mockup S1): a status mark, the lesson and its
 * minutes, the whole row a link. No per-row buttons or icon chips — the day reads
 * at a glance. Errors are coalesced into the page banner, so this stays quiet.
 */
export function TodayPlanCompact({
  state,
  lessonIndex,
  suggestedRows = [],
}: {
  state: PanelState<PlanTodayItem[]>;
  lessonIndex: LessonIndex;
  suggestedRows?: TodayRowModel[];
}) {
  const { t } = useTranslation();
  const planned = state.status === "ready" ? state.data : [];
  const rows = planned.length > 0 ? buildTodayRows(planned, lessonIndex) : suggestedRows;
  const done = planned.filter(item => isDoneStatus(item.status)).length;

  return (
    <div className="flex flex-col rounded-card border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-2 text-sm font-heading text-foreground">
          <Target size={15} aria-hidden className="shrink-0 text-rose" />
          <span className="truncate">{t("Your learning today")}</span>
        </h2>
        {rows.length > 0 ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            {t("{{done}}/{{total}} done", { done, total: rows.length })}
          </span>
        ) : null}
      </div>

      <div className="mt-2.5">
        {state.status === "loading" ? <PanelLoading /> : null}
        {state.status === "ready" && rows.length === 0 ? (
          <PanelEmpty message={t("Nothing planned for today.")} />
        ) : null}
        {planned.length === 0 && suggestedRows.length > 0 ? (
          <p className="mb-2 text-xs text-muted-foreground">{t("Suggested from your courses.")}</p>
        ) : null}
        {rows.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {rows.map((row, index) => {
              const item = planned[index];
              const doneRow = !!item && isDoneStatus(item.status);
              return (
                <li key={row.key}>
                  <Link
                    href={row.href}
                    className="flex items-center gap-2.5 rounded-control px-2 py-1.5 transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {doneRow ? (
                      <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-success-surface text-success-foreground">
                        <Check size={11} strokeWidth={3} aria-hidden />
                      </span>
                    ) : (
                      <span aria-hidden className="size-4 shrink-0 rounded-full border border-border-strong" />
                    )}
                    <span
                      className={`min-w-0 flex-1 truncate text-sm ${
                        doneRow ? "text-muted-foreground" : "text-foreground"
                      }`}
                    >
                      {row.title}
                    </span>
                    {row.minutes !== null ? (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t("{{count}} min", { count: row.minutes })}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </div>
  );
}