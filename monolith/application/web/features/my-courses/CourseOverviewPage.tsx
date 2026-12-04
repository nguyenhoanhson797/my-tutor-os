"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Circle, CircleDashed, Pencil } from "lucide-react";
import { Card, Skeleton, Tag } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { PageContainer, ProgressBar, buttonClass, InlineAlert, LessonOrdinalChip } from "@/shared/ui";
import { platformFetch } from "@/shared/api/platform";
import { listCourses } from "@/features/studio/api";
import { courseEditHref } from "@/features/studio/links";

import { fetchRelease, settle } from "@/features/learner-home/api";
import type {
  CourseReleaseView,
  EnrollmentSummaryView,
  PanelState,
} from "@/features/learner-home/types";

const resumeClass = buttonClass({ variant: "ink" });
const editClass = buttonClass({ variant: "secondary" }, "gap-1.5");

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
          setEditHref(courseEditHref(result.value.course_id));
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
      <PageContainer>
        <div role="status" aria-label={t("Loading…")}>
          <Skeleton active paragraph={{ rows: 8 }} />
        </div>
      </PageContainer>
    );
  }

  if (enrollment.status === "error" || release.status === "error") {
    return (
      <PageContainer>
        <Link
          href="/learn/courses"
          className="inline-flex items-center gap-1.5 text-sm text-brand-text hover:underline"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          {t("Back to My Courses")}
        </Link>
        <InlineAlert appearance="surface" tone="danger" className="mt-4 rounded-control bg-destructive-surface p-3 text-sm text-destructive-soft-foreground">
          {t("Course could not be loaded.")}
        </InlineAlert>
      </PageContainer>
    );
  }

  const data = release.data;
  const enrollmentData = enrollment.data;
  const completed = new Set(enrollmentData.completed_lesson_ids);
  const lessons = data.modules.flatMap(module => module.lessons);
  // Reading order across modules decides each lesson's ordinal, so the number
  // and the outline's order can never drift apart.
  const lessonPosition = new Map(lessons.map((lesson, index) => [lesson.id, index + 1]));
  const resumeLesson = enrollmentData.resume_lesson_id ?? lessons[0]?.id;
  const resumePosition = resumeLesson ? (lessonPosition.get(resumeLesson) ?? 0) : 0;
  const percent = Math.round(enrollmentData.progress_percent);

  return (
    <PageContainer>
      <Link
        href="/learn/courses"
        className="inline-flex items-center gap-1.5 text-sm text-brand-text hover:underline"
      >
        <ArrowLeft size={15} aria-hidden="true" />
        {t("Back to My Courses")}
      </Link>

      <header className="mt-4 rounded-card border border-border bg-card p-panel shadow-card">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-label text-muted-foreground">
              {t("Course overview")}
            </p>
            <h1 className="mt-1 text-2xl font-strong text-foreground">{data.title}</h1>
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
          {/* The ordinal of the lesson Resume opens, read against the course
              total. It sits with the progress block so the two describe the
              same thing: where in the course the learner is. */}
          {resumePosition > 0 ? (
            <div className="mb-3">
              <LessonOrdinalChip number={resumePosition} total={lessons.length} />
            </div>
          ) : null}
          <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("Course progress")}</span>
            <span>{t("{{percent}}% complete", { percent })}</span>
          </div>
          <ProgressBar value={percent} label={t("Course progress")} />
        </div>
      </header>

      <section className="mt-5" aria-label={t("Course outline")}>
        <h2 className="text-lg font-strong text-foreground">{t("Course outline")}</h2>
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
              <h3 className="text-sm font-strong text-foreground">{module.title}</h3>
              <ol className="mt-2 space-y-1">
                {module.lessons.map(lesson => {
                  const isCompleted = completed.has(lesson.id);
                  const isCurrent = enrollmentData.resume_lesson_id === lesson.id;
                  // Not started is derived, never fetched: a lesson the learner
                  // has neither finished nor reached. It is still an open link,
                  // so the label says what has happened, not that it is locked.
                  const isUpcoming = !isCompleted && !isCurrent;
                  const number = lessonPosition.get(lesson.id) ?? 0;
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
                        ) : isCurrent ? (
                          <Circle
                            size={17}
                            aria-hidden="true"
                            className="shrink-0 text-brand-text"
                          />
                        ) : (
                          <CircleDashed
                            size={17}
                            aria-hidden="true"
                            className="shrink-0 text-muted-foreground"
                          />
                        )}
                        <span className="truncate">{lesson.title}</span>
                      </Link>
                      <span className="flex flex-wrap items-center gap-2">
                        {number > 0 ? (
                          <span className="text-xs tabular-nums text-muted-foreground">
                            {t("Lesson {{number}} of {{total}}", {
                              number,
                              total: lessons.length,
                            })}
                          </span>
                        ) : null}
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
                        ) : (
                          <Tag className="m-0">{t("Upcoming")}</Tag>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </Card>
          ))}
        </div>
      </section>
    </PageContainer>
  );
}
