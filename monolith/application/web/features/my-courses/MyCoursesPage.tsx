"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, Bookmark, Clock, GraduationCap, PenTool, Plus, Users } from "lucide-react";
import { Button, Card, Empty, Skeleton, Tabs, Tag } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { PageContainer, PageHeader, ProgressBar, buttonClass, InlineAlert } from "@/shared/ui";
import { canAuthor } from "@/shared/contracts/ui-context";
import { useUiContext } from "@/features/platform/ui-context";
import { needsAccount } from "@/features/platform/identity/account";
import { AccountNotice } from "@/features/platform/identity/AccountNotice";
import { usePlatformSession } from "@/features/platform/identity/SessionProvider";
import type { AccessibleCourse } from "@/shared/contracts/access";
import { CreateCourseDialog } from "@/features/studio/CreateCourseDialog";
import { useAuthoredCourses, type AuthoredCourse } from "@/features/studio/useAuthoredCourses";
import { courseEditHref } from "@/features/studio/links";
import { DeleteCourseDialog } from "@/features/studio/DeleteCourseDialog";
import type { RemovalOutcome } from "@/features/studio/courseRemoval";
import { notify } from "@/shared/state/notifications";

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

import { EditLink } from "@/features/studio/EditLink";
import { useCatalogEnrollments } from "@/features/market/useCatalogEnrollments";

import { CreatedCourseCard, type OwnEnrollment } from "./CreatedCourseCard";
import { StartCourseAction } from "./StartCourseAction";
import { mergeCourseRows, type CourseRow } from "./mergeCourses";

type EnrollmentRow = Extract<CourseRow, { kind: "enrollment" }>;

const resumeClass = buttonClass({ variant: "ink", size: "sm" });
const outlineButton = buttonClass({ variant: "secondary", size: "sm" }, "text-brand-text");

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
    <InlineAlert appearance="surface" tone="danger" className="rounded-control bg-destructive-surface p-3 text-sm text-destructive-soft-foreground">
      {message}
    </InlineAlert>
  );
}

/** Where a learner's enrollment picks up: the current lesson, else the course page. */
function resumeHrefFor(enrollment: EnrollmentSummaryView): string {
  return enrollment.current_lesson_id
    ? `/learn/courses/${encodeURIComponent(enrollment.id)}/lessons/${encodeURIComponent(enrollment.current_lesson_id)}`
    : `/learn/courses/${encodeURIComponent(enrollment.id)}`;
}

function EnrollmentCard({
  enrollment,
  editHref,
  courses,
  zone,
  locale,
}: {
  enrollment: EnrollmentSummaryView;
  editHref: string | null;
  courses: AccessibleCourse[];
  zone?: string;
  locale: string;
}) {
  const { t } = useTranslation();
  const title = courses.find(course => course.id === enrollment.course_id)?.title ?? t("Course");
  const resumeHref = resumeHrefFor(enrollment);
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
          <h3 className="mt-2 truncate text-base font-strong text-foreground">{title}</h3>
          {enrollment.current_lesson_title ? (
            <p className="mt-0.5 text-sm text-muted-foreground">
              {enrollment.current_lesson_title}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {editHref ? <EditLink href={editHref} title={title} /> : null}
          <Link href={resumeHref} className={resumeClass}>
            {enrollment.status === "completed" ? t("Review course") : t("Resume")}
          </Link>
        </div>
      </div>
      <div className="mt-3">
        <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
          <span>{t("Course progress")}</span>
          <span>{t("{{percent}}% complete", { percent: Math.round(enrollment.percent) })}</span>
        </div>
        <ProgressBar
          value={Math.round(enrollment.percent)}
          label={t("Course progress")}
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
  const { context } = useUiContext();
  const { session } = usePlatformSession();
  // Shared courses arrive through other people's accounts, so a visitor without
  // one (the desktop's local owner included) sees the account notice, not an
  // empty list that would read as "nobody has shared anything".
  const accountOnly = needsAccount(session);
  const authoring = canAuthor(context);
  const authored = useAuthoredCourses(authoring);
  const [creating, setCreating] = useState(false);
  const router = useRouter();
  // Starting a shared course is an enrollment, then the course's own page.
  const { enroll, enrollingId, error: enrollError } = useCatalogEnrollments();
  const [attempted, setAttempted] = useState<string | null>(null);
  // The created course whose archive-or-delete confirmation is open, and the ones removed this session.
  const [removal, setRemoval] = useState<{ id: string; title: string } | null>(null);
  const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(() => new Set());
  const reloadAuthored = authored.reload;

  async function startCourse(course: AccessibleCourse) {
    setAttempted(course.id);
    const created = await enroll(course);
    if (created) router.push(`/learn/courses/${encodeURIComponent(created.id)}`);
  }

  // A course the user authored starts from its latest release, the same way a shared one does.
  async function startCreated(item: AuthoredCourse) {
    if (!item.latestRelease) return;
    setAttempted(item.course.id);
    const created = await enroll({ id: item.course.id, release_id: item.latestRelease.id });
    if (created) router.push(`/learn/courses/${encodeURIComponent(created.id)}`);
  }

  // The sidebar and the old Studio address land here with ?new=1. Open the dialog
  // once and drop the flag, so a reload does not reopen it.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("new") !== "1") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL is the external system this state mirrors
    setCreating(true);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  // Reloads the enrollment and accessible-course lists. Runs on mount and after a removal.
  const refreshCourseLists = useCallback(() => {
    void settle(fetchEnrollmentSummaries()).then(result => {
      setEnrollments(result.ok ? { status: "ready", data: result.value.items } : { status: "error" });
    });
    void settle(fetchAccessibleCourses()).then(result => {
      if (result.ok) {
        setCourses(result.value.items);
        setCoursesFailed(false);
      } else {
        setCoursesFailed(true);
      }
    });
  }, []);

  useEffect(() => {
    let active = true;
    refreshCourseLists();
    void settle(fetchLearningProfile()).then(result => {
      if (active && result.ok) setProfile(result.value);
    });
    return () => {
      active = false;
    };
  }, [refreshCourseLists]);

  // Closes the dialog, hides the card at once, then refetches both course lists from the server.
  const finishRemoval = useCallback(
    (outcome: RemovalOutcome) => {
      setRemoval(null);
      setRemovedIds(previous => new Set(previous).add(outcome.courseId));
      if (outcome.kind === "gone") {
        notify(t("This course was already removed."), { tone: "info" });
      } else {
        notify(outcome.result.archived ? t("Course archived") : t("Course deleted"), {
          tone: "success",
        });
      }
      reloadAuthored();
      refreshCourseLists();
    },
    [reloadAuthored, refreshCourseLists, t],
  );

  const zone = useMemo(() => timeZoneOf(profile), [profile]);
  const enrolled = useMemo(
    () => (enrollments.status === "ready" ? enrollments.data : []),
    [enrollments],
  );
  const ownEnrollmentByCourse = useMemo(
    () =>
      new Map<string, OwnEnrollment>(
        enrolled.map(enrollment => [
          enrollment.course_id,
          { href: resumeHrefFor(enrollment), completed: enrollment.status === "completed" },
        ]),
      ),
    [enrolled],
  );
  const visibleAuthored = authored.items.filter(item => !removedIds.has(item.course.id));
  const rows = mergeCourseRows(enrolled, visibleAuthored);
  // All keeps the learning side; Created lists every course the user authored, enrolled or not.
  const isEnrollment = (row: CourseRow): row is EnrollmentRow => row.kind === "enrollment";
  const allRows = rows.filter(isEnrollment);
  const completedRows = rows.filter(
    (row): row is EnrollmentRow => isEnrollment(row) && row.enrollment.status === "completed",
  );
  const shared = courses.filter(course => !course.enrolled && course.grant_source === "shared");

  const list = (items: EnrollmentRow[]) => (
    <ul className="space-y-3">
      {items.map(row => (
        <li key={row.enrollment.id}>
          <EnrollmentCard
            enrollment={row.enrollment}
            editHref={row.editHref}
            courses={courses}
            zone={zone}
            locale={i18n.language}
          />
        </li>
      ))}
    </ul>
  );

  const allLoading = enrollments.status === "loading";
  const allPane = (
    <div className="pt-2">
      {allLoading ? <Loading /> : null}
      {enrollments.status === "error" ? (
        <ErrorLine message={t("Your courses could not be loaded.")} />
      ) : null}
      {enrollments.status === "ready" && !allLoading && allRows.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("No enrolled courses yet.")}>
          <Link href="/discover" className={outlineButton}>
            {t("Discover courses")}
          </Link>
        </Empty>
      ) : null}
      {enrollments.status === "ready" && allRows.length > 0 ? list(allRows) : null}
    </div>
  );

  const createdPane = (
    <div className="pt-2">
      {authored.status === "loading" ? <Loading /> : null}
      {authored.status === "error" ? (
        <ErrorLine message={t("Your created courses could not be loaded.")} />
      ) : null}
      {authored.status === "ready" && visibleAuthored.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("No created courses yet.")} />
      ) : null}
      {visibleAuthored.length > 0 ? (
        <ul className="space-y-3">
          {visibleAuthored.map(item => (
            <li key={"created-" + item.course.id}>
              <CreatedCourseCard
                item={item}
                editHref={courseEditHref(item.course.id)}
                enrollment={ownEnrollmentByCourse.get(item.course.id) ?? null}
                busy={enrollingId === item.course.id}
                error={attempted === item.course.id ? enrollError : ""}
                onStart={() => void startCreated(item)}
                onDelete={() => setRemoval({ id: item.course.id, title: item.course.title })}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );

  const completedPane = (
    <div className="pt-2">
      {enrollments.status === "loading" ? <Loading /> : null}
      {enrollments.status === "error" ? (
        <ErrorLine message={t("Your courses could not be loaded.")} />
      ) : null}
      {enrollments.status === "ready" && completedRows.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("No completed courses yet.")} />
      ) : null}
      {enrollments.status === "ready" && completedRows.length > 0 ? list(completedRows) : null}
    </div>
  );

  const sharedPane = (
    <div className="space-y-3 pt-2">
      {coursesFailed ? <ErrorLine message={t("Your shared courses could not be loaded.")} /> : null}
      {!coursesFailed && accountOnly ? (
        <AccountNotice
          message={t("Courses shared with you live in an account. Sign in to see them here.")}
          returnPath="/learn/courses"
        />
      ) : null}
      {!coursesFailed && !accountOnly && shared.length === 0 ? (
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
                    <h3 className="mt-2 truncate text-base font-strong text-foreground">
                      {course.title}
                    </h3>
                    {course.creator_display_name ? (
                      <p className="text-sm text-muted-foreground">
                        {t("By {{name}}", { name: course.creator_display_name })}
                      </p>
                    ) : null}
                  </div>
                  <StartCourseAction
                    course={course}
                    busy={enrollingId === course.id}
                    error={attempted === course.id ? enrollError : ""}
                    onStart={() => void startCourse(course)}
                  />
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
    <PageContainer>
      <PageHeader
        className="pb-0"
        title={t("My Courses")}
        description={t("Continue where you left off, or review a completed course.")}
        actions={
          authoring ? (
            <Button
              type="primary"
              icon={<Plus className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setCreating(true)}
            >
              {t("Create course")}
            </Button>
          ) : undefined
        }
      />
      <Tabs
        className="mt-5"
        defaultActiveKey="all"
        destroyOnHidden
        items={[
          {
            key: "all",
            label: (
              <span className="inline-flex items-center gap-1.5">
                <BookOpen size={15} aria-hidden="true" />
                {t("All")}
              </span>
            ),
            children: allPane,
          },
          ...(authoring
            ? [
                {
                  key: "created",
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      <PenTool size={15} aria-hidden="true" />
                      {t("Created")}
                    </span>
                  ),
                  children: createdPane,
                },
              ]
            : []),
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
      {authoring ? (
        <CreateCourseDialog
          open={creating}
          agentAvailable={false}
          onCancel={() => setCreating(false)}
        />
      ) : null}
      {removal ? (
        <DeleteCourseDialog
          key={removal.id}
          courseId={removal.id}
          courseTitle={removal.title}
          onClose={() => setRemoval(null)}
          onDone={finishRemoval}
        />
      ) : null}
    </PageContainer>
  );
}
