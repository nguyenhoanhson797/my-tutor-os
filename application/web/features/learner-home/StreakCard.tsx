"use client";

import { Check, Flame } from "lucide-react";
import { useTranslation } from "react-i18next";

import { weekdayLabel } from "./time";
import type { PanelState, StreakView } from "./types";
import { HomePanel, PanelError, PanelLoading } from "./panel";

export function StreakCard({
  state,
  quiet = false,
  stacked = false,
}: {
  state: PanelState<StreakView>;
  /** The agentic home coalesces panel errors into one page banner. */
  quiet?: boolean;
  /**
   * Stack the week under the summary. The context rail is a narrow flex column
   * where the viewport-based `sm:` row would overflow and be clipped.
   */
  stacked?: boolean;
}) {
  const { t, i18n } = useTranslation();
  return (
    <HomePanel
      title={t("Learning streak")}
      icon={<Flame size={17} />}
      iconTone="success"
      className={stacked ? undefined : "self-start"}
    >
      {state.status === "loading" ? <PanelLoading /> : null}
      {state.status === "error" && !quiet ? (
        <PanelError message={t("Your streak could not be loaded.")} />
      ) : null}
      {state.status === "ready" ? (
        <div
          className={`flex flex-col gap-4${
            stacked ? "" : " sm:flex-row sm:items-center sm:justify-between"
          }`}
        >
          <div className="shrink-0">
            <p className="text-3xl font-heading tracking-tight text-foreground">
              {t(state.data.current_days === 1 ? "{{count}} day" : "{{count}} days", {
                count: state.data.current_days,
              })}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {state.data.current_days === 0
                ? t("Start your streak today.")
                : t("Keep it up! You're on a roll.")}
            </p>
            <p className="mt-0.5 text-size-micro text-muted-foreground">
              {t(
                state.data.longest_days === 1
                  ? "Longest streak: {{count}} day"
                  : "Longest streak: {{count}} days",
                { count: state.data.longest_days },
              )}
            </p>
          </div>
          <ol
            className="flex shrink-0 items-end justify-between gap-0.5"
            aria-label={t("This week")}
          >
            {state.data.week.map(day => (
              <li key={day.date} className="flex flex-col items-center gap-1.5">
                <span className="text-size-micro font-label text-muted-foreground">
                  {weekdayLabel(day.date, i18n.language)}
                </span>
                <span
                  aria-label={
                    day.active
                      ? t("Active on {{date}}", { date: day.date })
                      : t("Inactive on {{date}}", { date: day.date })
                  }
                  className={`flex size-avatar-xs items-center justify-center rounded-full border ${
                    day.active
                      ? "border-success bg-success text-[color:var(--color-success-foreground)]"
                      : "border-border bg-card text-transparent"
                  }`}
                >
                  <Check size={14} strokeWidth={3} aria-hidden="true" />
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </HomePanel>
  );
}
