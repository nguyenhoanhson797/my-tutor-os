"use client";

import { useTranslation } from "react-i18next";
import { Folder, ListChecks } from "lucide-react";
import { cn } from "@/shared/ui";

export interface PreviewOutlineLesson {
  id: string;
  title: string;
  /** A lesson whose learner-visible blocks are all quizzes. */
  assessment?: boolean;
}

export interface PreviewOutlineModule {
  id: string;
  title: string;
  lessons: PreviewOutlineLesson[];
}

export interface PreviewOutlineProps {
  modules: PreviewOutlineModule[];
  selectedLessonId: string | null;
  onSelectLesson: (lessonId: string) => void;
  /** The drawer already titles the panel, so it hides this heading. */
  showHeading?: boolean;
}

/**
 * Read-only lesson outline for the Preview tab. The editable `OutlineTree`
 * belongs to the builder draft (dnd, rename, add/delete through
 * `StudioContext`); the preview reads the frozen `previewDraft` payload, so it
 * reuses the outline's row recipe and `model` helpers without the editing
 * controls.
 */
export function PreviewOutline({
  modules,
  selectedLessonId,
  onSelectLesson,
  showHeading = true,
}: PreviewOutlineProps) {
  const { t } = useTranslation();

  return (
    <nav aria-label={t("Course outline")} className="min-w-0">
      {showHeading ? (
        <h2 className="mb-3 px-1 text-size-base font-strong text-foreground">
          {t("Course outline")}
        </h2>
      ) : null}
      <ol className="space-y-3">
        {modules.map(module => (
          <li key={module.id}>
            <p className="flex items-center gap-1.5 px-1 text-sm font-strong text-foreground">
              <Folder className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 truncate">{module.title}</span>
            </p>
            <ol className="ml-2 mt-1 space-y-0.5 border-l border-border pl-2">
              {module.lessons.map((lesson, index) => {
                const current = lesson.id === selectedLessonId;
                return (
                  <li key={lesson.id}>
                    <button
                      type="button"
                      aria-current={current ? "true" : undefined}
                      onClick={() => onSelectLesson(lesson.id)}
                      className={cn(
                        // A phone row is a real 40px touch target (the studio
                        // bar uses the same literal for the same reason); the
                        // desktop column keeps the tighter outline rhythm.
                        "flex w-full items-center gap-2 rounded-control px-1 py-1.5 text-left text-sm",
                        "min-h-10 lg:min-h-0",
                        current
                          ? "bg-accent font-label text-brand-soft-foreground"
                          : "text-foreground hover:bg-surface-subtle",
                      )}
                    >
                      {lesson.assessment ? (
                        <span role="img" aria-label={t("Assessment")} className="text-teal">
                          <ListChecks className="h-4 w-4" aria-hidden="true" />
                        </span>
                      ) : (
                        <span
                          className="w-4 shrink-0 text-xs text-muted-foreground"
                          aria-hidden="true"
                        >
                          {index + 1}
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate">{lesson.title}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </li>
        ))}
      </ol>
    </nav>
  );
}
