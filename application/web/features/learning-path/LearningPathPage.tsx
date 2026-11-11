"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Compass, Plus, Target } from "lucide-react";
import { Button, Card, Skeleton, Tag } from "@/shared/ui/antd";
import { PageContainer, PageHeader } from "@/shared/ui";
import { useTranslation } from "react-i18next";

import { ProgressRing } from "@/features/learning-path/ProgressRing";
import { canAuthor } from "@/shared/contracts/ui-context";
import { useUiContext } from "@/features/platform/ui-context";
import { CreatePathDialog } from "@/features/studio/paths/CreatePathDialog";

import { fetchGoals, fetchMasteryTopics, settle } from "@/features/learner-home/api";
import type { GoalView, MasteryTopicView, PanelState } from "@/features/learner-home/types";

import { FollowedPaths } from "@/features/learning-path/FollowedPaths";

import { InlineAlert } from "@/shared/ui";
function stateTag(goal: GoalView, t: (key: string) => string) {
  if (goal.status === "completed") return <Tag color="success">{t("Completed")}</Tag>;
  if (goal.status === "overdue") return <Tag color="warning">{t("Overdue")}</Tag>;
  return <Tag color="processing">{t("Active")}</Tag>;
}

function masteryColor(level: MasteryTopicView["level"]) {
  if (level === "strong")
    return { background: "var(--color-success-soft)", color: "var(--color-success-soft-foreground)", borderColor: "var(--color-success-soft)" };
  if (level === "developing")
    return { background: "var(--color-warning-soft)", color: "var(--color-warning-soft-foreground)", borderColor: "var(--color-warning-soft)" };
  return { background: "var(--color-info-soft)", color: "var(--color-info-soft-foreground)", borderColor: "var(--color-info-soft)" };
}

export function LearningPathPage() {
  const { t } = useTranslation();
  const [goals, setGoals] = useState<PanelState<GoalView[]>>({ status: "loading" });
  const [topics, setTopics] = useState<PanelState<MasteryTopicView[]>>({ status: "loading" });
  const { context } = useUiContext();
  const authoring = canAuthor(context);
  const [creating, setCreating] = useState(false);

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
    <PageContainer>
      <PageHeader
        className="pb-0"
        title={t("My Paths")}
        description={t("Your goals and the topics your graded work shows.")}
        actions={
          authoring ? (
            <Button
              type="primary"
              icon={<Plus className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setCreating(true)}
            >
              {t("Create path")}
            </Button>
          ) : undefined
        }
      />

      <div className="mt-5">
        <FollowedPaths authoring={authoring} />
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <Card
          variant="outlined"
          className="border-border bg-card shadow-card"
          styles={{ body: { padding: 20 } }}
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-strong text-foreground">
              <Target size={18} aria-hidden="true" className="text-brand-text" />
              {t("Your goals")}
            </h2>
            <Link href="/learn/planner" className="text-sm font-label text-brand-text hover:underline">
              {t("Open planner")}
            </Link>
          </div>
          {goals.status === "loading" ? (
            <div role="status" aria-label={t("Loading…")}>
              <Skeleton active paragraph={{ rows: 4 }} />
            </div>
          ) : null}
          {goals.status === "error" ? (
            <InlineAlert appearance="plain" tone="danger" className="text-sm text-destructive">
              {t("Your goals could not be loaded.")}
            </InlineAlert>
          ) : null}
          {goals.status === "ready" && goals.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">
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
                        <h3 className="truncate text-sm font-strong text-foreground">
                          {goal.title}
                        </h3>
                        {stateTag(goal, t)}
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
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
          className="border-border bg-card shadow-card"
          styles={{ body: { padding: 20 } }}
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-strong text-foreground">
              <Compass size={18} aria-hidden="true" className="text-brand-text" />
              {t("Topic mastery")}
            </h2>
            <Link href="/learn/progress" className="text-sm font-label text-brand-text hover:underline">
              {t("View progress")}
            </Link>
          </div>
          {topics.status === "loading" ? (
            <div role="status" aria-label={t("Loading…")}>
              <Skeleton active paragraph={{ rows: 4 }} />
            </div>
          ) : null}
          {topics.status === "error" ? (
            <InlineAlert appearance="plain" tone="danger" className="text-sm text-destructive">
              {t("Your topic map could not be loaded.")}
            </InlineAlert>
          ) : null}
          {topics.status === "ready" && topics.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">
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
                    className="flex items-center gap-3 rounded-card border border-border p-3"
                  >
                    {topic.score === null ? (
                      <span
                        aria-hidden="true"
                        className="flex size-avatar-xl shrink-0 items-center justify-center rounded-full border border-dashed border-border"
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
                      </span>
                    ) : (
                      <ProgressRing value={topic.score} size={40} />
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-label text-foreground">{topic.topic}</p>
                      <div className="mt-1 flex items-center gap-2">
                        <Tag className="m-0" style={masteryColor(topic.level)}>
                          {label}
                        </Tag>
                        <span className="text-xs text-muted-foreground">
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
      {authoring ? <CreatePathDialog open={creating} onCancel={() => setCreating(false)} /> : null}
    </PageContainer>
  );
}
