"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";

import { InlineAlert, Skeleton } from "@/shared/ui";
import { LessonFrame } from "@/shared/lesson/LessonFrame";
import { useLessonLayout } from "@/shared/lesson/LessonLayoutContext";
import { LessonOutlinePanel } from "@/shared/lesson/LessonOutlinePanel";

import { type LessonLinkMode, lessonHref } from "./lessonLinks";
import { LessonArticle } from "./LessonArticle";
import { LessonChrome } from "./LessonChrome";
import { TutorDock } from "./TutorDock";
import { useLessonPrefetch } from "./useLessonPrefetch";
import { useLesson } from "./useLessonSession";

/**
 * The learner lesson player: a compact bar, a collapsible outline on the left,
 * the lesson in the middle and the tutor on the right. The frame is shared with
 * the builder's Preview, so both surfaces fix or float the outline in the same
 * cases.
 */
export function LessonLayout({
  onSwitchMode,
  mode,
}: {
  onSwitchMode?: () => void;
  mode?: LessonLinkMode;
}) {
  return <LessonPlayerFrame onSwitchMode={onSwitchMode} mode={mode} />;
}

function LessonPlayerFrame({
  onSwitchMode,
  mode,
}: {
  onSwitchMode?: () => void;
  mode?: LessonLinkMode;
}) {
  const { t } = useTranslation();
  const session = useLesson();
  const { enrollmentId, status } = session;

  if (status === "loading") {
    return (
      <div role="status" aria-label={t("Loading…")} className="p-4 md:p-6">
        <Skeleton className="h-7 w-64" />
        <div className="mt-6 space-y-3">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
    );
  }

  if (status === "error" || !session.data) {
    return (
      <div className="p-4 md:p-6">
        <Link
          href={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
          className="inline-flex items-center gap-1.5 text-sm text-brand-text hover:underline"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          {t("Back to course")}
        </Link>
        <InlineAlert
          appearance="surface"
          tone="danger"
          className="mt-4 rounded-control bg-destructive-surface p-3 text-sm text-destructive-soft-foreground"
        >
          {t("Lesson could not be loaded.")}
        </InlineAlert>
      </div>
    );
  }

  return (
    <LessonFrame
      chrome={<LessonChrome onSwitchMode={onSwitchMode} />}
      outline={<LearnerOutline mode={mode} />}
      tutor={<LearnerTutor />}
    >
      <LessonArticle />
    </LessonFrame>
  );
}

/** The learner outline: session data, link rows and the course map footer. */
function LearnerOutline({ mode }: { mode?: LessonLinkMode }) {
  const { enrollmentId, lessonId, outlineModules } = useLesson();
  const prefetch = useLessonPrefetch(enrollmentId, lessonId).handlersFor;
  const { toggleOutline } = useLessonLayout();

  return (
    <LessonOutlinePanel
      modules={outlineModules}
      selectedLessonId={lessonId}
      onClose={toggleOutline}
      hrefForLesson={id => lessonHref(enrollmentId, id, mode)}
      linkHandlersForLesson={id => (id === lessonId ? undefined : prefetch(id))}
      courseHref={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
    />
  );
}

/** The tutor dock, closed through the frame's panel state. */
function LearnerTutor() {
  const { toggleChat } = useLessonLayout();
  return <TutorDock framed={false} onClose={toggleChat} />;
}
