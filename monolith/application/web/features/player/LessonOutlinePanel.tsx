"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Map as MapIcon, PanelLeftClose } from "lucide-react";

import { Button, LessonOutline } from "@/shared/ui";

import { lessonHref, type LessonLinkMode } from "./lessonLinks";
import { useLessonPrefetch } from "./useLessonPrefetch";
import { useLesson } from "./useLessonSession";

/** The player's left panel: the course's modules and lessons, current one marked. */
export function LessonOutlinePanel({
  onClose,
  mode,
}: {
  onClose: () => void;
  mode?: LessonLinkMode;
}) {
  const { t } = useTranslation();
  const { enrollmentId, lessonId, outlineModules } = useLesson();
  // Hovering or focusing an outline row warms that lesson's bootstrap (item 472 slice 2).
  const prefetch = useLessonPrefetch(enrollmentId, lessonId).handlersFor;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border pl-3 pr-2">
        <h2 className="min-w-0 flex-1 truncate py-2.5 text-sm font-strong text-foreground">
          {t("Lesson outline")}
        </h2>
        <Button
          type="text"
          aria-label={t("Hide lesson outline")}
          aria-expanded
          aria-controls="lesson-outline"
          icon={<PanelLeftClose className="h-4 w-4" aria-hidden="true" />}
          onClick={onClose}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {outlineModules.length > 0 ? (
          <LessonOutline
            modules={outlineModules}
            selectedLessonId={lessonId}
            hrefForLesson={id => lessonHref(enrollmentId, id, mode)}
            linkHandlersForLesson={id => (id === lessonId ? undefined : prefetch(id))}
            showHeading={false}
          />
        ) : (
          <p className="px-1 text-sm text-muted-foreground">
            {t("The course outline is unavailable.")}
          </p>
        )}

        <Link
          href={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
          className="mt-4 inline-flex min-h-control items-center gap-1.5 px-1 text-sm font-label text-brand-text hover:underline lg:min-h-0"
        >
          <MapIcon size={15} aria-hidden="true" />
          {t("Course map")}
        </Link>
      </div>
    </div>
  );
}
