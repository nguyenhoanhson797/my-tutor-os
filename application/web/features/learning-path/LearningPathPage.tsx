"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Compass, Target } from "lucide-react";
import { Card, Skeleton, Tag } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { ProgressRing } from "@/components/space/learning/ProgressRing";

import { fetchGoals, fetchMasteryTopics, settle } from "@/features/learner-home/api";
import type { GoalView, MasteryTopicView, PanelState } from "@/features/learner-home/types";

import { FollowedPaths } from "@/features/learning-path/FollowedPaths";

function stateTag(goal: GoalView, t: (key: string) => string) {
  if (goal.status === "completed") return <Tag color="success">{t("Completed")}</Tag>;
  if (goal.status === "overdue") return <Tag color="warning">{t("Overdue")}</Tag>;
  return <Tag color="processing">{t("Active")}</Tag>;
}

function masteryColor(level: MasteryTopicView["level"]) {
  if (level === "strong")
    return { background: "var(--success-surface)", color: "var(--success-foreground)", borderColor: "var(--success-surface)" };
  if (level === "developing")
    return { background: "var(--warning-surface)", color: "var(--warning-foreground)", borderColor: "var(--warning-surface)" };
  return { background: "var(--info-surface)", color: "var(--info-foreground)", borderColor: "var(--info-surface)" };
}

export function LearningPathPage() {
  const { t } = useTranslation();
  const [goals, setGoals] = useState<PanelState<GoalView[]>>({ status: "loading" });
  const [topics, setTopics] = useState<PanelState<MasteryTopicView[]>>({ status: "loading" });

  useEffect(() => {
    let active = true;
    void settle(fetchGoals()).then(result => {
      if (active) setGoals(result.ok ? { status: "ready", data: result.value.items } : { status: "error" });
    });
    void settle(fetchMasteryTopics()).then(result => {
      if (active) setTopics(result.ok ? { status: "ready", data: result.value } : { status: "error" });
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 lg:px-6">
      <header>
        <h1 className="text-2xl font-semibold text-[var(--foreground)]">{t("Learning Path")}</h1>
        <p className="mt-1 text-sm text-[var(--muted-foreground)]">
          {t("Your goals and the topics your graded work shows.")}
        </p>
      </header>

      <div className="mt-5">
        <FollowedPaths />
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <Card
          variant="outlined"
          className="border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-card)]"
          styles={{ body: { padding: 20 } }}
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--foreground)]">
              <Target size={18} aria-hidden="true" className="text-[var(--primary)]" />
              {t("Your goals")}
            </h2>
            <Link href="/learn/planner" className="text-sm font-medium text-[var(--primary)] hover:underline">
              {t("Open planner")}
            </Link>
          </div>
          {goals.status === "loading" ? (
            <div role="status" aria-label={t("Loading…")}>
              <Skeleton active paragraph={{ rows: 4 }} />
            </div>
          ) : null}
          {goals.status === "error" ? (
            <p role="alert" className="text-sm text-[var(--destructive)]">
              {t("Your goals could not be loaded.")}
            </p>
          ) : null}
          {goals.status === "ready" && goals.data.length === 0 ? (
            <p className="text-sm text-[var(--muted-foreground)]">
              {t("No goals yet. Create a goal in the planner.")}
            </p>
          ) : null}
          {goals.status === "ready" && goals.data.length > 0 ? (
            <ul className="space-y-4">
              {goals.data.map(goal => {
                const percent = goal.progress.total
                  ? Math.round((goal.progress.done / goal.progress.total) * 100)
                  : 0;
                return (
                  <li key={goal.id} className="flex items-start gap-3">
                    <ProgressRing value={percent / 100} size={40} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-sm font-semibold text-[var(--foreground)]">
                          {goal.title}
                        </h3>
                        {stateTag(goal, t)}
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                        <span>
                          {t("{{done}} of {{total}} lessons", {
                            done: goal.progress.done,
                            total: goal.progress.total,
                          })}
                        </span>
                        <span aria-hidden="true">{" · "}</span>
                        <span>{t("Target {{date}}", { date: goal.target_date })}</span>
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </Card>

        <Card
          variant="outlined"
          className="border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-card)]"
          styles={{ body: { padding: 20 } }}
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--foreground)]">
              <Compass size={18} aria-hidden="true" className="text-[var(--primary)]" />
              {t("Topic mastery")}
            </h2>
            <Link href="/learn/progress" className="text-sm font-medium text-[var(--primary)] hover:underline">
              {t("View progress")}
            </Link>
          </div>
          {topics.status === "loading" ? (
            <div role="status" aria-label={t("Loading…")}>
              <Skeleton active paragraph={{ rows: 4 }} />
            </div>
          ) : null}
          {topics.status === "error" ? (
            <p role="alert" className="text-sm text-[var(--destructive)]">
              {t("Your topic map could not be loaded.")}
            </p>
          ) : null}
          {topics.status === "ready" && topics.data.length === 0 ? (
            <p className="text-sm text-[var(--muted-foreground)]">
              {t("No topics yet. Topics appear after graded assessments.")}
            </p>
          ) : null}
          {topics.status === "ready" && topics.data.length > 0 ? (
            <ul className="grid gap-3 xl:grid-cols-2">
              {topics.data.map(topic => {
                const label =
                  topic.level === "strong"
                    ? t("Strong")
                    : topic.level === "developing"
                      ? t("Developing")
                      : t("New");
                return (
                  <li
                    key={topic.topic}
                    className="flex items-center gap-3 rounded-xl border border-[var(--border)] p-3"
                  >
                    {topic.score === null ? (
                      <span
                        aria-hidden="true"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-dashed border-[var(--border)]"
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--muted-foreground)]" />
                      </span>
                    ) : (
                      <ProgressRing value={topic.score} size={40} />
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--foreground)]">{topic.topic}</p>
                      <div className="mt-1 flex items-center gap-2">
                        <Tag className="m-0" style={masteryColor(topic.level)}>
                          {label}
                        </Tag>
                        <span className="text-xs text-[var(--muted-foreground)]">
                          {topic.score === null
                            ? t("Not scored yet")
                            : t("Score {{score}}", { score: Math.round(topic.score * 100) })}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </Card>
      </div>
    </main>
  );
}
