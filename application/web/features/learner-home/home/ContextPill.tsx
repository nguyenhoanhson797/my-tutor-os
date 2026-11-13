"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown, Flame, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge, buttonClass } from "@/shared/ui";

import type { ContinueModel } from "../dashboard-model";
import { buildTodayRows } from "../dashboard-model";
import type { HomeDashboard } from "../useHomeDashboard";

/**
 * The sticky context pill of the chat face (mockup S2). It keeps Today's
 * summary visible while the thread scrolls, expands into a snapshot without
 * leaving the conversation, and offers the full briefing as a return path.
 * The thread itself is never touched by any of these actions.
 */
export function ContextPill({
  dashboard,
  continueModel,
  onOpenBriefing,
}: {
  dashboard: HomeDashboard;
  continueModel: ContinueModel | null;
  onOpenBriefing: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const planItems = dashboard.plan.status === "ready" ? dashboard.plan.data : [];
  const rows =
    planItems.length > 0
      ? buildTodayRows(planItems, dashboard.lessonIndex)
      : dashboard.suggestedRows;
  const done = planItems.filter(
    item => item.status === "done" || item.status === "completed",
  ).length;
  const nextRow = rows.find(row => row.kind !== "review") ?? rows[0] ?? null;
  const nextTitle = nextRow?.title ?? continueModel?.lessonTitle ?? null;
  const streakDays =
    dashboard.streak.status === "ready" ? dashboard.streak.data.current_days : null;
  const topics = dashboard.mastery.status === "ready" ? dashboard.mastery.data.slice(0, 2) : [];

  return (
    <div className="sticky top-0 z-sticky shrink-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="flex min-h-control w-full items-center gap-2 rounded-full border border-border bg-card px-4 py-1.5 text-left text-sm shadow-card transition hover:border-border-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Sun size={15} aria-hidden className="shrink-0 text-warning" />
        <span className="font-strong text-foreground">{t("Today")}</span>
        {rows.length > 0 ? (
          <span className="text-muted-foreground">
            {t("{{done}}/{{total}} done", { done, total: rows.length })}
          </span>
        ) : null}
        {nextTitle ? (
          <span className="hidden min-w-0 flex-1 truncate text-muted-foreground sm:inline">
            {t("Next: {{title}}", { title: nextTitle })}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        <ChevronDown
          size={15}
          aria-hidden
          className={`ml-auto shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open ? (
        <div className="mt-2 flex flex-col gap-3 rounded-card border border-border bg-card p-4 shadow-card">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-strong text-foreground">{t("Today snapshot")}</h3>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenBriefing();
              }}
              className="text-sm font-label text-brand-text hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("Open full briefing")}
            </button>
          </div>

          {nextRow ? (
            <div className="flex items-center gap-3 rounded-control bg-secondary px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-strong text-foreground">{nextRow.title}</p>
                {nextRow.context ? (
                  <p className="truncate text-xs text-muted-foreground">{nextRow.context}</p>
                ) : null}
              </div>
              <Link
                href={nextRow.href}
                className={buttonClass({ variant: "primary", size: "sm" }, "shrink-0")}
              >
                {t("Continue")}
              </Link>
            </div>
          ) : continueModel?.lessonHref ? (
            <div className="flex items-center gap-3 rounded-control bg-secondary px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-strong text-foreground">
                  {continueModel.lessonTitle ?? continueModel.title}
                </p>
                <p className="truncate text-xs text-muted-foreground">{continueModel.title}</p>
              </div>
              <Link
                href={continueModel.lessonHref}
                className={buttonClass({ variant: "primary", size: "sm" }, "shrink-0")}
              >
                {t("Continue")}
              </Link>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("Nothing planned for today.")}</p>
          )}

          {streakDays !== null || topics.length > 0 ? (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {streakDays !== null ? (
                <span className="inline-flex items-center gap-1">
                  <Flame size={13} aria-hidden className="text-success" />
                  {t(streakDays === 1 ? "{{count}} day" : "{{count}} days", { count: streakDays })}
                </span>
              ) : null}
              {topics.map(topic => (
                <Badge
                  key={topic.topic}
                  tone={
                    topic.level === "strong"
                      ? "success"
                      : topic.level === "developing"
                        ? "warning"
                        : "info"
                  }
                >
                  {topic.topic}
                  {topic.score !== null ? ` · ${Math.round(topic.score * 100)}` : ""}
                </Badge>
              ))}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}