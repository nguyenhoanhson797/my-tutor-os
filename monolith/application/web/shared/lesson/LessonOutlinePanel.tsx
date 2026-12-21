"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Map as MapIcon, PanelLeftClose } from "lucide-react";

import { Button, LessonOutline, type LessonOutlineModule } from "@/shared/ui";
import type { LessonOutlineLinkHandlers } from "@/shared/ui/LessonOutline";

export interface LessonOutlinePanelProps {
  modules: LessonOutlineModule[];
  selectedLessonId?: string | null;
  /** Hides the panel; the frame keeps the rail button to reopen it. */
  onClose: () => void;
  /** A picker (the preview): rows are buttons that switch the lesson. */
  onSelectLesson?: (lessonId: string) => void;
  /** Navigation (the learner player): rows are links to the lesson route. */
  hrefForLesson?: (lessonId: string) => string;
  /** Hover and focus handlers for a lesson's row link (a prefetch); optional. */
  linkHandlersForLesson?: (lessonId: string) => LessonOutlineLinkHandlers | undefined;
  /** Where the footer course link goes; omitted when there is no course to open. */
  courseHref?: string;
}

/**
 * The outline body of the lesson frame's left panel: the course's modules and
 * lessons, the current one marked, and one optional footer link. The frame owns
 * the panel column/drawer, so the learner player and the builder preview share
 * this exact header, padding and row anatomy.
 */
export function LessonOutlinePanel({
  modules,
  selectedLessonId = null,
  onClose,
  onSelectLesson,
  hrefForLesson,
  linkHandlersForLesson,
  courseHref,
}: LessonOutlinePanelProps) {
  const { t } = useTranslation();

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
        {modules.length > 0 ? (
          <LessonOutline
            modules={modules}
            selectedLessonId={selectedLessonId}
            onSelectLesson={onSelectLesson}
            hrefForLesson={hrefForLesson}
            linkHandlersForLesson={linkHandlersForLesson}
            showHeading={false}
          />
        ) : (
          <p className="px-1 text-sm text-muted-foreground">
            {t("The course outline is unavailable.")}
          </p>
        )}

        {courseHref ? (
          <Link
            href={courseHref}
            className="mt-4 inline-flex min-h-control items-center gap-1.5 px-1 text-sm font-label text-brand-text hover:underline lg:min-h-0"
          >
            <MapIcon size={15} aria-hidden="true" />
            {t("Course map")}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
