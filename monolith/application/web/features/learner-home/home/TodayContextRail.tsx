"use client";

import { useState, type MouseEventHandler, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { SegmentedControl } from "@/shared/ui/controls";

import { ContinueLearningCard } from "../ContinueLearningCard";
import { KnowledgeSnapshot } from "../KnowledgeSnapshot";
import { StreakCard } from "../StreakCard";
import { TodayPlanList } from "../TodayPlanList";
import type { HomeDashboard } from "../useHomeDashboard";

type RailTab = "plan" | "progress";

/**
 * Today's data, docked beside the chat (mockup S2). The same content serves
 * the desktop rail and the mobile bottom sheet; errors are coalesced into the
 * page banner, so the panels here stay quiet. The actions row is the home's
 * chrome — Briefing, History and New chat — kept out of the chat column.
 */
export function TodayContextRail({
  dashboard,
  className = "",
  actions,
  onActionActivated,
}: {
  dashboard: HomeDashboard;
  className?: string;
  /** Briefing / History / New chat, rendered at the top of the rail. */
  actions?: ReactNode;
  /** Runs before an action's own handler (the touch sheet closes itself). */
  onActionActivated?: MouseEventHandler<HTMLDivElement>;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<RailTab>("plan");

  return (
    <div className={`flex min-h-0 flex-col gap-3 ${className}`}>
      {actions ? (
        <div
          className="flex shrink-0 items-center justify-between gap-2"
          onClickCapture={onActionActivated}
        >
          {actions}
        </div>
      ) : null}
      <SegmentedControl<RailTab>
        label={t("Today context")}
        value={tab}
        onChange={setTab}
        block
        options={[
          { value: "plan", label: t("Plan") },
          { value: "progress", label: t("Progress") },
        ]}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-0.5">
        {tab === "plan" ? (
          <>
            <TodayPlanList
              quiet
              state={dashboard.plan}
              lessonIndex={dashboard.lessonIndex}
              suggestedRows={dashboard.suggestedRows}
            />
            <ContinueLearningCard
              quiet
              stretch={false}
              state={dashboard.enrollments}
              courses={dashboard.courses}
            />
          </>
        ) : (
          <>
            <StreakCard quiet stacked state={dashboard.streak} />
            <KnowledgeSnapshot quiet stretch={false} state={dashboard.mastery} />
            <ContinueLearningCard
              quiet
              stretch={false}
              state={dashboard.enrollments}
              courses={dashboard.courses}
            />
          </>
        )}
      </div>
    </div>
  );
}
