"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BookOpen, Bookmark, Clock, GraduationCap, Users } from "lucide-react";
import { Card, Empty, Progress, Skeleton, Tabs, Tag } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { platformFetch } from "@/features/platform/api";
import type { AccessibleCourse } from "@/features/platform/explore/access";

import {
  fetchAccessibleCourses,
  fetchEnrollmentSummaries,
  fetchLearningProfile,
  settle,
} from "@/features/learner-home/api";
import { formatDateTime, timeZoneOf } from "@/features/learner-home/time";
import type {
  EnrollmentSummaryView,
  LearningProfileView,
  PanelState,
} from "@/features/learner-home/types";

const resumeClass =
  "inline-flex h-8 items-center justify-center rounded-control bg-ink px-3 text-sm font-medium text-ink-foreground transition hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const outlineButton =
  "inline-flex h-8 items-center justify-center rounded-control border border-border px-3 text-sm font-medium text-brand-text transition hover:bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Loading() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-label={t("Loading…")}>
      <Skeleton active paragraph={{ rows: 5 }} />
    </div>
  );
}

function ErrorLine({ message }: { message: string }) {
  return (
    <p role="alert" className="rounded-control bg-destructive-surface p-3 text-sm text-destructive-soft-foreground">
      {message}
    </p>
  );
}

function EnrollmentCard({
  enrollment,
  courses,
  zone,
  locale,
}: {
  enrollment: EnrollmentSummaryView;
  courses: AccessibleCourse[];
  zone?: string;
  locale: string;
}) {
  const { t } = useTranslation();
  const title = courses.find(course => course.id === enrollment.course_id)?.title ?? t("Course");
  const resumeHref = enrollment.current_lesson_id
    ? `/learn/courses/${encodeURIComponent(enrollment.id)}/lessons/${encodeURIComponent(enrollment.current_lesson_id)}`
    : `/learn/courses/${encodeURIComponent(enrollment.id)}`;
  return (
    <Card
      variant="outlined"
      className="border-border bg-card"
      styles={{ body: { padding: 18 } }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Tag color={enrollment.status === "completed" ? "success" : "processing"} className="m-0">
              {enrollment.status === "completed" ? t("Completed") : t("In progress")}
            </Tag>
            {enrollment.module_title ? (
              <span className="text-xs text-muted-foreground">{enrollment.module_title}</span>
            ) : null}
          </div>
          <h3 className="mt-2 truncate text-base font-semibold text-foreground">{title}</h3>
          {enrollment.current_lesson_title ? (
            <p className="mt-0.5 text-sm text-muted-foreground">
              {enrollment.current_lesson_title}
            </p>
          ) : null}
        </div>
        <Link href={resumeHref} className={resumeClass}>
          {enrollment.status === "completed" ? t("Review course") : t("Resume")}
        </Link>
      </div>
      <div className="mt-3">
        <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
          <span>{t("Course progress")}</span>
          <span>{t("{{percent}}% complete", { percent: Math.round(enrollment.percent) })}</span>
        </div>
        <Progress
          percent={Math.round(enrollment.percent)}
          showInfo={false}
          strokeColor="var(--color-brand)"
          aria-label={t("Course progress")}
        />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          {t(
            enrollment.counts.modules === 1 ? "{{count}} module" : "{{count}} modules",
            { count: enrollment.counts.modules },
          )}
        </span>
        <span>
          {t(
            enrollment.counts.lessons === 1 ? "{{count}} lesson" : "{{count}} lessons",
            { count: enrollment.counts.lessons },
          )}
        </span>
        <span>
          {t(
            enrollment.counts.assessments === 1
              ? "{{count}} assessment"
              : "{{count}} assessments",
            { count: enrollment.counts.assessments },
          )}
        </span>
        <span className="inline-flex items-center gap-1">
          <Clock size={13} aria-hidden="true" />
          {enrollment.last_activity_at
            ? t("Last activity {{date}}", {
                date: formatDateTime(enrollment.last_activity_at, zone, locale),
              })
            : t("No activity yet")}
        </span>
      </div>
    </Card>
  );
}

export function MyCoursesPage() {
  const { t, i18n } = useTranslation();
  const [enrollments, setEnrollments] = useState<PanelState<EnrollmentSummaryView[]>>({
    status: "loading",
  });
  const [courses, setCourses] = useState<AccessibleCourse[]>([]);
  const [coursesFailed, setCoursesFailed] = useState(false);
  const [profile, setProfile] = useState<LearningProfileView | null>(null);

  useEffect(() => {
    let active = true;
    void settle(fetchEnrollmentSummaries()).then(result => {
      if (active) setEnrollments(result.ok ? { status: "ready", data: result.value.items } : { status: "error" });
    });
    void settle(fetchAccessibleCourses()).then(result => {
      if (!active) return;
      if (result.ok) setCourses(result.value.items);
      else setCoursesFailed(true);
    });
    void settle(fetchLearningProfile()).then(result => {
      if (active && result.ok) setProfile(result.value);
    });
    return () => {
      active = false;
    };
  }, []);

  const zone = useMemo(() => timeZoneOf(profile), [profile]);
  const enrolled = enrollments.status === "ready" ? enrollments.data : [];
  const completed = enrolled.filter(item => item.status === "completed");
  const shared = courses.filter(course => !course.enrolled && course.grant_source === "shared");

  const list = (items: EnrollmentSummaryView[]) => (
    <ul className="space-y-3">
      {items.map(item => (
        <li key={item.id}>
          <EnrollmentCard enrollment={item} courses={courses} zone={zone} locale={i18n.language} />
        </li>
      ))}
    </ul>
  );

  const enrolledPane = (
    <div className="pt-2">
      {enrollments.status === "loading" ? <Loading /> : null}
      {enrollments.status === "error" ? (
        <ErrorLine message={t("Your courses could not be loaded.")} />
      ) : null}
      {enrollments.status === "ready" && enrolled.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("No enrolled courses yet.")}>
          <Link href="/discover" className={outlineButton}>
            {t("Discover courses")}
          </Link>
        </Empty>
      ) : null}
      {enrollments.status === "ready" && enrolled.length > 0 ? list(enrolled) : null}
    </div>
  );

  const completedPane = (
    <div className="pt-2">
      {enrollments.status === "loading" ? <Loading /> : null}
      {enrollments.status === "error" ? (
        <ErrorLine message={t("Your courses could not be loaded.")} />
      ) : null}
      {enrollments.status === "ready" && completed.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("No completed courses yet.")} />
      ) : null}
      {enrollments.status === "ready" && completed.length > 0 ? list(completed) : null}
    </div>
  );

  const sharedPane = (
    <div className="space-y-3 pt-2">
      {coursesFailed ? <ErrorLine message={t("Your shared courses could not be loaded.")} /> : null}
      {!coursesFailed && shared.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("No shared courses yet.")} />
      ) : null}
      {shared.length > 0 ? (
        <ul className="space-y-3">
          {shared.map(course => (
            <li key={course.id}>
              <Card
                variant="outlined"
                className="border-border bg-card"
                styles={{ body: { padding: 18 } }}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Tag color="blue" className="m-0">
                        {t("Shared with me")}
                      </Tag>
                      <span className="text-xs text-muted-foreground">
                        {t(
                          course.module_count === 1
                            ? "{{count}} module"
                            : "{{count}} modules",
                          { count: course.module_count },
                        )}
                      </span>
                    </div>
                    <h3 className="mt-2 truncate text-base font-semibold text-foreground">
                      {course.title}
                    </h3>
                    {course.creator_display_name ? (
                      <p className="text-sm text-muted-foreground">
                        {t("By {{name}}", { name: course.creator_display_name })}
                      </p>
                    ) : null}
                  </div>
                  <Link href="/discover" className={outlineButton}>
                    {t("Open in Discover")}
                  </Link>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );

  const bookmarksPane = (
    <div className="pt-2">
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={t(
          "Bookmarks are saved per lesson. A list of bookmarks is not available yet; open a lesson to view its bookmarked blocks.",
        )}
      />
    </div>
  );

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 lg:px-6">
      <header>
        <h1 className="text-2xl font-semibold text-foreground">{t("My Courses")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("Continue where you left off, or review a completed course.")}
        </p>
      </header>
      <Tabs
        className="mt-5"
        defaultActiveKey="enrolled"
        destroyOnHidden
        items={[
          {
            key: "enrolled",
            label: (
              <span className="inline-flex items-center gap-1.5">
                <BookOpen size={15} aria-hidden="true" />
                {t("Enrolled")}
              </span>
            ),
            children: enrolledPane,
          },
          {
            key: "shared",
            label: (
              <span className="inline-flex items-center gap-1.5">
                <Users size={15} aria-hidden="true" />
                {t("Shared with me")}
              </span>
            ),
            children: sharedPane,
          },
          {
            key: "completed",
            label: (
              <span className="inline-flex items-center gap-1.5">
                <GraduationCap size={15} aria-hidden="true" />
                {t("Completed")}
              </span>
            ),
            children: completedPane,
          },
          {
            key: "bookmarks",
            label: (
              <span className="inline-flex items-center gap-1.5">
                <Bookmark size={15} aria-hidden="true" />
                {t("Bookmarks")}
              </span>
            ),
            children: bookmarksPane,
          },
        ]}
      />
    </main>
  );
}
