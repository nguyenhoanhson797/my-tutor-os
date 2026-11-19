"use client";

import { Flame } from "lucide-react";
import { useTranslation } from "react-i18next";

import { PanelLoading } from "../panel";
import { weekdayLabel } from "../time";
import type { PanelState, StreakView } from "../types";

/**
 * A compact streak for the briefing grid: the day count and the week's marks,
 * without the full card's longest-streak copy. Same real data as the dashboard.
 */
export function StreakCompact({ state }: { state: PanelState<StreakView> }) {
  const { t, i18n } = useTranslation();

  return (
    <div className="flex flex-col rounded-card border border-border bg-card p-4">
      <h2 className="flex items-center gap-2 text-sm font-heading text-foreground">
        <Flame size={15} aria-hidden className="shrink-0 text-success" />
        {t("Learning streak")}
      </h2>
      <div className="mt-2.5">
        {state.status === "loading" ? <PanelLoading /> : null}
        {state.status === "ready" ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-2xl font-heading tracking-tight text-foreground">
              {t(state.data.current_days === 1 ? "{{count}} day" : "{{count}} days", {
                count: state.data.current_days,
              })}
            </p>
            <ol className="flex shrink-0 items-end gap-1" aria-label={t("This week")}>
              {state.data.week.map(day => (
                <li key={day.date} className="flex flex-col items-center gap-1">
                  <span className="text-size-micro font-label text-muted-foreground">
                    {weekdayLabel(day.date, i18n.language)}
                  </span>
                  <span
                    aria-label={
                      day.active
                        ? t("Active on {{date}}", { date: day.date })
                        : t("Inactive on {{date}}", { date: day.date })
                    }
                    className={`size-3 rounded-full border ${
                      day.active ? "border-success bg-success" : "border-border bg-card"
                    }`}
                  />
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </div>
    </div>
  );
}