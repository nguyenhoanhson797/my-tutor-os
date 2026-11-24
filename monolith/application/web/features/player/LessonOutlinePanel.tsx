"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Map as MapIcon, PanelLeftClose } from "lucide-react";

import { Button, LessonOutline, type LessonOutlineModule } from "@/shared/ui";

import { useLesson } from "./useLessonSession";

/** The player's left panel: the course's modules and lessons, current one marked. */
export function LessonOutlinePanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { enrollmentId, lessonId, release } = useLesson();

  const modules = useMemo<LessonOutlineModule[]>(() => {
    if (release.status !== "ready") return [];
    return release.data.modules.map(module => ({
      id: module.id,
      title: module.title,
      lessons: module.lessons.map(lesson => ({
        id: lesson.id,
        title: lesson.title,
        assessment:
          lesson.blocks.length > 0 && lesson.blocks.every(block => block.type.startsWith("quiz.")),
      })),
    }));
  }, [release]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border pl-3 pr-2">
        <h2 className="min-w-0 flex-1 truncate py-2.5 text-sm font-strong text-foreground">
          {t("Lesson outline")}
        </h2>
        <Button
          type="text"
          size="small"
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
            selectedLessonId={lessonId}
            hrefForLesson={id =>
              `/learn/courses/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(id)}`
            }
            showHeading={false}
          />
        ) : (
          <p className="px-1 text-sm text-muted-foreground">
            {t("The course outline is unavailable.")}
          </p>
        )}

        <Link
          href={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
          className="mt-4 inline-flex items-center gap-1.5 px-1 text-sm font-label text-brand-text hover:underline"
        >
          <MapIcon size={15} aria-hidden="true" />
          {t("Course map")}
        </Link>
      </div>
    </div>
  );
}
