"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Circle, Pencil } from "lucide-react";
import { Card, Progress, Skeleton, Tag } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { platformFetch } from "@/features/platform/api";
import { listCourses } from "@/features/studio/api";

import { fetchRelease, settle } from "@/features/learner-home/api";
import type {
  CourseReleaseView,
  EnrollmentSummaryView,
  PanelState,
} from "@/features/learner-home/types";

const resumeClass =
  "inline-flex h-control items-center justify-center rounded-control bg-ink px-4 text-sm font-medium text-ink-foreground transition hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const editClass =
  "inline-flex h-control items-center justify-center gap-1.5 rounded-control border-control bg-card px-4 text-sm font-medium text-foreground transition hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function CourseOverviewPage({ enrollmentId }: { enrollmentId: string }) {
  const { t } = useTranslation();
  const [enrollment, setEnrollment] = useState<PanelState<EnrollmentSummaryView>>({
    status: "loading",
  });
  const [release, setRelease] = useState<PanelState<CourseReleaseView>>({ status: "loading" });
  // Set only when the viewer authored this course: Learn's edit mode for it.
  const [editHref, setEditHref] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const result = await settle(
        platformFetch<EnrollmentSummaryView>(
          `/enrollments/${encodeURIComponent(enrollmentId)}`,
        ),
      );
      if (!active) return;
      if (!result.ok) {
        setEnrollment({ status: "error" });
        setRelease({ status: "error" });
        return;
      }
      setEnrollment({ status: "ready", data: result.value });
      void settle(listCourses()).then(owned => {
        if (!active || !owned.ok) return;
        if (owned.value.items.some(course => course.id === result.value.course_id)) {
          setEditHref(`/create/courses/${encodeURIComponent(result.value.course_id)}/builder`);
        }
      });
      const content = await settle(fetchRelease(result.value.release_id));
      if (!active) return;
      setRelease(content.ok ? { status: "ready", data: content.value } : { status: "error" });
    })();
    return () => {
      active = false;
    };
  }, [enrollmentId]);

  if (enrollment.status === "loading" || release.status === "loading") {
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-6 lg:px-6">
        <div role="status" aria-label={t("Loading…")}>
          <Skeleton active paragraph={{ rows: 8 }} />
        </div>
      </main>
    );
  }

  if (enrollment.status === "error" || release.status === "error") {
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-6 lg:px-6">
        <Link
          href="/learn/courses"
          className="inline-flex items-center gap-1.5 text-sm text-brand-text hover:underline"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          {t("Back to My Courses")}
        </Link>
        <p role="alert" className="mt-4 rounded-control bg-destructive-surface p-3 text-sm text-destructive-soft-foreground">
          {t("Course could not be loaded.")}
        </p>
      </main>
    );
  }

  const data = release.data;
  const enrollmentData = enrollment.data;
  const completed = new Set(enrollmentData.completed_lesson_ids);
  const lessons = data.modules.flatMap(module => module.lessons);
  const resumeLesson = enrollmentData.resume_lesson_id ?? lessons[0]?.id;
  const percent = Math.round(enrollmentData.progress_percent);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 lg:px-6">
      <Link
        href="/learn/courses"
        className="inline-flex items-center gap-1.5 text-sm text-brand-text hover:underline"
      >
        <ArrowLeft size={15} aria-hidden="true" />
        {t("Back to My Courses")}
      </Link>

      <header className="mt-4 rounded-card border border-border bg-card p-5 shadow-card">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">
              {t("Course overview")}
            </p>
            <h1 className="mt-1 text-2xl font-semibold text-foreground">{data.title}</h1>
            {data.description ? (
              <p className="mt-1 text-sm text-muted-foreground">{data.description}</p>
            ) : null}
            <p className="mt-2 text-xs text-muted-foreground">
              {t("Your enrollment is pinned to release {{number}}.", { number: data.release_number })}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {editHref ? (
              <Link href={editHref} className={editClass}>
                <Pencil size={15} aria-hidden="true" />
                {t("Edit course")}
              </Link>
            ) : null}
            {resumeLesson ? (
              <Link
                href={`/learn/courses/${encodeURIComponent(enrollmentData.id)}/lessons/${encodeURIComponent(resumeLesson)}`}
                className={resumeClass}
              >
                {t("Resume")}
              </Link>
            ) : null}
          </div>
        </div>
        <div className="mt-4">
          <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("Course progress")}</span>
            <span>{t("{{percent}}% complete", { percent })}</span>
          </div>
          <Progress
            percent={percent}
            showInfo={false}
            strokeColor="var(--color-brand)"
            aria-label={t("Course progress")}
          />
        </div>
      </header>

      <section className="mt-5" aria-label={t("Course outline")}>
        <h2 className="text-lg font-semibold text-foreground">{t("Course outline")}</h2>
        {data.modules.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{t("This course has no lessons yet.")}</p>
        ) : null}
        <div className="mt-3 space-y-4">
          {data.modules.map(module => (
            <Card
              key={module.id}
              variant="outlined"
              className="border-border bg-card"
              styles={{ body: { padding: 18 } }}
            >
              <h3 className="text-sm font-semibold text-foreground">{module.title}</h3>
              <ol className="mt-2 space-y-1">
                {module.lessons.map(lesson => {
                  const isCompleted = completed.has(lesson.id);
                  const isCurrent = enrollmentData.resume_lesson_id === lesson.id;
                  const assessments = lesson.blocks.filter(block =>
                    block.type.startsWith("quiz."),
                  ).length;
                  return (
                    <li
                      key={lesson.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-control px-2 py-2 hover:bg-secondary"
                    >
                      <Link
                        href={`/learn/courses/${encodeURIComponent(enrollmentData.id)}/lessons/${encodeURIComponent(lesson.id)}`}
                        className="flex min-w-0 items-center gap-2 text-sm text-foreground hover:text-brand-text"
                      >
                        {isCompleted ? (
                          <CheckCircle2
                            size={17}
                            aria-hidden="true"
                            className="shrink-0 text-success"
                          />
                        ) : (
                          <Circle
                            size={17}
                            aria-hidden="true"
                            className="shrink-0 text-muted-foreground"
                          />
                        )}
                        <span className="truncate">{lesson.title}</span>
                      </Link>
                      <span className="flex items-center gap-2">
                        {assessments > 0 ? (
                          <span className="text-xs text-muted-foreground">
                            {t(
                              assessments === 1
                                ? "{{count}} assessment"
                                : "{{count}} assessments",
                              { count: assessments },
                            )}
                          </span>
                        ) : null}
                        {isCompleted ? (
                          <Tag color="success" className="m-0">
                            {t("Completed")}
                          </Tag>
                        ) : isCurrent ? (
                          <Tag color="processing" className="m-0">
                            {t("Current lesson")}
                          </Tag>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </Card>
          ))}
        </div>
      </section>
    </main>
  );
}
