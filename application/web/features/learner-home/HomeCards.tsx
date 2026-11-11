"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";

import { buttonClass } from "@/shared/ui";
import { ContinueLearningCard } from "./ContinueLearningCard";
import { KnowledgeSnapshot } from "./KnowledgeSnapshot";
import { RecommendationGrid } from "./RecommendationGrid";
import { StreakCard } from "./StreakCard";
import { TodayPlanList } from "./TodayPlanList";
import type { HomeDashboard } from "./useHomeDashboard";

export function HomeCards({ dashboard }: { dashboard: HomeDashboard }) {
  const { t } = useTranslation();
  const {
    streak,
    plan,
    enrollments,
    mastery,
    recommendations,
    courses,
    lessonIndex,
    suggestedRows,
    ratings,
    firstRun,
  } = dashboard;

  if (firstRun) {
    return (
      <section className="mt-section max-w-2xl rounded-card border border-border bg-card p-card-lg shadow-card">
        <h2 className="text-lg font-strong text-foreground">{t("Start learning")}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {t(
            "Pick a course that matches your goal, or set a goal and let the planner build the schedule.",
          )}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link
            href="/discover"
            className={buttonClass({ variant: "primary" })}
          >
            {t("Browse courses")}
          </Link>
          <Link
            href="/learn/planner"
            className={buttonClass({ variant: "secondary" })}
          >
            {t("Set a learning goal")}
          </Link>
        </div>
      </section>
    );
  }

  return (
    // grid-cols-1 is minmax(0,1fr): an implicit auto track would grow to the widest card's
    // min-content (its nowrap rows) and push the whole page wider than a phone screen.
    <div className="mt-section grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <TodayPlanList state={plan} lessonIndex={lessonIndex} suggestedRows={suggestedRows} />
      <ContinueLearningCard state={enrollments} courses={courses} />
      <StreakCard state={streak} />
      <KnowledgeSnapshot state={mastery} />
      <div className="min-w-0 lg:col-span-2">
        <RecommendationGrid
          state={recommendations}
          courses={courses}
          enrollments={enrollments.status === "ready" ? enrollments.data : null}
          lessonIndex={lessonIndex}
          ratings={ratings}
        />
      </div>
    </div>
  );
}
