"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BookOpen, Brain, Flame, Info, ListChecks, TrendingUp } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AccessibleCourse } from "@/shared/contracts/access";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  IconChip,
  PageContainer,
  PageHeader,
  ProgressBar,
  Skeleton,
  StatTile,
  buttonClass,
  type ProgressTone,
} from "@/shared/ui";

import {
  fetchAccessibleCourses,
  fetchEnrollmentSummaries,
  fetchMasteryTopics,
  fetchStreak,
  settle,
} from "@/features/learner-home/api";
import type {
  EnrollmentSummaryView,
  MasteryTopicView,
  PanelState,
  StreakView,
} from "@/features/learner-home/types";

/** One letter for the weekday of a `YYYY-MM-DD` day, in the learner's language. */
function weekdayInitial(date: string, locale: string): string {
  const parsed = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return "";
  return new Intl.DateTimeFormat(locale, { weekday: "narrow" }).format(parsed);
}

function topicTone(level: MasteryTopicView["level"]): ProgressTone {
  if (level === "strong") return "success";
  if (level === "developing") return "warning";
  return "primary";
}

/**
 * Loading placeholder for a panel. The design-system skeleton is a single bar,
 * so a panel draws one bar per line it is about to fill — the antd `Skeleton`
 * this replaces pulled the whole `@/shared/ui/antd` bridge into the route for
 * the same effect (see the route budget in scripts/route_budgets.mjs).
 */
function PanelSkeleton({ rows }: { rows: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className={index === rows - 1 ? "h-3 w-2/3" : "h-3"} />
      ))}
    </div>
  );
}

export function ProgressPage() {
  const { t, i18n } = useTranslation();
  const [streak, setStreak] = useState<PanelState<StreakView>>({ status: "loading" });
  const [topics, setTopics] = useState<PanelState<MasteryTopicView[]>>({ status: "loading" });
  const [enrollments, setEnrollments] = useState<PanelState<EnrollmentSummaryView[]>>({
    status: "loading",
  });
  const [courses, setCourses] = useState<AccessibleCourse[]>([]);
  // One bump reloads every panel, so a single Retry recovers the whole page.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    void settle(fetchStreak()).then(result => {
      if (active) setStreak(result.ok ? { status: "ready", data: result.value } : { status: "error" });
    });
    void settle(fetchMasteryTopics()).then(result => {
      if (active) setTopics(result.ok ? { status: "ready", data: result.value } : { status: "error" });
    });
    void settle(fetchEnrollmentSummaries()).then(result => {
      if (active) {
        setEnrollments(result.ok ? { status: "ready", data: result.value.items } : { status: "error" });
      }
    });
    void settle(fetchAccessibleCourses()).then(result => {
      if (active && result.ok) setCourses(result.value.items);
    });
    return () => {
      active = false;
    };
  }, [version]);

  function retry() {
    setStreak({ status: "loading" });
    setTopics({ status: "loading" });
    setEnrollments({ status: "loading" });
    setVersion(value => value + 1);
  }

  const failed =
    streak.status === "error" || topics.status === "error" || enrollments.status === "error";

  const completed = useMemo(
    () => (enrollments.status === "ready" ? enrollments.data.filter(row => row.status === "completed") : []),
    [enrollments],
  );
  const totalCourses = enrollments.status === "ready" ? enrollments.data.length : 0;
  const completedCourses = completed.length;
  const lessonsCompleted =
    enrollments.status === "ready"
      ? enrollments.data.reduce((sum, row) => sum + (row.completed_lesson_ids?.length ?? 0), 0)
      : 0;
  const completionPercent = totalCourses ? Math.round((completedCourses / totalCourses) * 100) : 0;
  const strongTopics = topics.status === "ready" ? topics.data.filter(topic => topic.level === "strong").length : 0;
  const completionTitle = (courseId: string) =>
    courses.find(course => course.id === courseId)?.title ?? t("Course");

  return (
    <PageContainer>
      <PageHeader
        className="pb-0"
        title={t("Progress")}
        description={t("Streak history, topic mastery and completions from your own records.")}
      />

      {failed ? (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-warning-surface p-3 text-sm text-warning-foreground">
          <span>{t("Some of your progress data could not be loaded.")}</span>
          <Button variant="secondary" size="sm" onClick={retry}>
            {t("Retry")}
          </Button>
        </div>
      ) : null}

      <div className="mt-5 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatTile
          icon={<Flame size={18} />}
          iconTone="warning"
          value={
            streak.status === "ready"
              ? t("{{count}} days", { count: streak.data.current_days })
              : "—"
          }
          label={t("Current streak")}
        />
        <StatTile
          icon={<TrendingUp size={18} />}
          iconTone="success"
          value={enrollments.status === "ready" ? `${completionPercent}%` : "—"}
          label={t("Courses completed")}
          delta={
            enrollments.status === "ready" && totalCourses
              ? `${completedCourses}/${totalCourses}`
              : undefined
          }
        />
        <StatTile
          icon={<ListChecks size={18} />}
          iconTone="info"
          value={enrollments.status === "ready" ? lessonsCompleted : "—"}
          label={t("Lessons completed")}
        />
        <StatTile
          icon={<Brain size={18} />}
          iconTone="violet"
          value={topics.status === "ready" ? strongTopics : "—"}
          label={t("Strong topics")}
        />
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <Card className="p-5">
          <CardHeader
            icon={
              <IconChip tone="warning" size="sm">
                <Flame size={16} />
              </IconChip>
            }
            level={2}
            title={t("Learning streak")}
          />
          {streak.status === "loading" ? (
            <div role="status" aria-label={t("Loading…")}>
              <PanelSkeleton rows={2} />
            </div>
          ) : null}
          {streak.status === "ready" ? (
            <div className="mt-3">
              <p className="text-3xl font-heading tracking-tight text-foreground">
                {t(streak.data.current_days === 1 ? "{{count}} day" : "{{count}} days", {
                  count: streak.data.current_days,
                })}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t(
                  streak.data.longest_days === 1
                    ? "Longest streak: {{count}} day"
                    : "Longest streak: {{count}} days",
                  { count: streak.data.longest_days },
                )}
              </p>
              <ul className="mt-4 flex items-end gap-2" aria-label={t("This week")}>
                {streak.data.week.map(day => (
                  <li key={day.date} className="flex flex-col items-center gap-1.5">
                    <span
                      role="img"
                      aria-label={
                        day.active
                          ? t("Active on {{date}}", { date: day.date })
                          : t("Inactive on {{date}}", { date: day.date })
                      }
                      className={`size-avatar-sm rounded-full border ${
                        day.active ? "border-success bg-success" : "border-input bg-card"
                      }`}
                    />
                    <span aria-hidden="true" className="text-xs text-muted-foreground">
                      {weekdayInitial(day.date, i18n.language)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>

        <Card className="p-5">
          <CardHeader
            icon={
              <IconChip tone="info" size="sm">
                <Brain size={16} />
              </IconChip>
            }
            level={2}
            title={t("Topic mastery")}
          />
          {topics.status === "loading" ? (
            <div role="status" aria-label={t("Loading…")} className="mt-3">
              <PanelSkeleton rows={3} />
            </div>
          ) : null}
          {topics.status === "ready" && topics.data.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              {t("No topic mastery yet. Complete a graded assessment to see topics here.")}
            </p>
          ) : null}
          {topics.status === "ready" && topics.data.length > 0 ? (
            <ul className="mt-3 space-y-4">
              {topics.data.map(topic => {
                const label =
                  topic.level === "strong"
                    ? t("Strong")
                    : topic.level === "developing"
                      ? t("Developing")
                      : t("New");
                return (
                  <li key={topic.topic}>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-label text-foreground">
                        {topic.topic}
                      </span>
                      <Badge
                        tone={
                          topic.level === "strong"
                            ? "success"
                            : topic.level === "developing"
                              ? "warning"
                              : "info"
                        }
                      >
                        {label}
                      </Badge>
                    </div>
                    <ProgressBar
                      value={topic.score === null ? 0 : Math.round(topic.score * 100)}
                      tone={topicTone(topic.level)}
                      label={
                        topic.score === null
                          ? t("{{topic}}: not scored yet", { topic: topic.topic })
                          : t("{{topic}}: score {{score}}", {
                              topic: topic.topic,
                              score: Math.round(topic.score * 100),
                            })
                      }
                    />
                  </li>
                );
              })}
            </ul>
          ) : null}
        </Card>
      </div>

      <Card className="mt-5 p-5">
        <CardHeader
          icon={
            <IconChip tone="success" size="sm">
              <BookOpen size={16} />
            </IconChip>
          }
          level={2}
          title={t("Completed courses")}
          action={
            enrollments.status === "ready" ? (
              <span className="text-xs text-muted-foreground">
                {t("{{done}} of {{total}} courses completed", {
                  done: completedCourses,
                  total: totalCourses,
                })}
              </span>
            ) : undefined
          }
        />
        <div className="mt-3">
          {enrollments.status === "loading" ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("Loading…")}
            </p>
          ) : null}
          {enrollments.status === "ready" && completed.length === 0 ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-muted-foreground">{t("No completed courses yet.")}</p>
              <Link href="/discover" className={buttonClass({ variant: "secondary", size: "sm" })}>
                {t("Browse courses")}
              </Link>
            </div>
          ) : null}
          {completed.length > 0 ? (
            <ul className="space-y-2">
              {completed.map(course => (
                <li
                  key={course.id}
                  className="flex items-center justify-between gap-2 rounded-card bg-secondary px-3 py-2.5"
                >
                  <span className="text-sm font-label text-foreground">{completionTitle(course.course_id)}</span>
                  <Badge tone="success">{t("Completed")}</Badge>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </Card>

      <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Info size={14} aria-hidden="true" />
        {t("Topic levels come from graded attempts only.")}
      </p>
    </PageContainer>
  );
}
