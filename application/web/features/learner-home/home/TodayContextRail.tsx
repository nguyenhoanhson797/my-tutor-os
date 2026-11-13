"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { SegmentedControl } from "@/shared/ui";

import { ContinueLearningCard } from "../ContinueLearningCard";
import { KnowledgeSnapshot } from "../KnowledgeSnapshot";
import { StreakCard } from "../StreakCard";
import { TodayPlanList } from "../TodayPlanList";
import type { HomeDashboard } from "../useHomeDashboard";

type RailTab = "plan" | "progress";

/**
 * Today's data, docked beside the chat (mockup S2). The same content serves
 * the desktop rail and the mobile bottom sheet; errors are coalesced into the
 * page banner, so the panels here stay quiet.
 */
export function TodayContextRail({
  dashboard,
  className = "",
}: {
  dashboard: HomeDashboard;
  className?: string;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<RailTab>("plan");

  return (
    <div className={`flex min-h-0 flex-col gap-4 ${className}`}>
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
            <ContinueLearningCard quiet state={dashboard.enrollments} courses={dashboard.courses} />
          </>
        ) : (
          <>
            <StreakCard quiet state={dashboard.streak} />
            <KnowledgeSnapshot quiet state={dashboard.mastery} />
            <ContinueLearningCard quiet state={dashboard.enrollments} courses={dashboard.courses} />
          </>
        )}
      </div>
    </div>
  );
}