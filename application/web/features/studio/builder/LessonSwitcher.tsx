"use client";

import { useTranslation } from "react-i18next";
import { Select } from "@/shared/ui/antd";
import { useStudio } from "../StudioContext";

/**
 * Lesson picker for the block-first builder. Course structure lives in the
 * course overview and the breadcrumb (`.domain-ui-plan/01-scope.md`), so the
 * canvas has this compact switch instead of a permanent outline tree.
 */
export function LessonSwitcher() {
  const { t } = useTranslation();
  const { draft, lessonId, selectLesson, selectBlock } = useStudio();
  const options = (draft.content?.modules ?? []).flatMap(module =>
    module.lessons.map(lesson => ({
      value: lesson.id,
      label: `${module.title} · ${lesson.title}`,
    })),
  );
  if (options.length === 0) return null;
  return (
    <Select
      size="small"
      aria-label={t("Lesson")}
      value={lessonId ?? options[0]?.value}
      options={options}
      onChange={next => {
        selectBlock(null);
        selectLesson(next);
      }}
      className="min-w-lesson-switcher max-w-lesson-switcher-wide flex-1"
      popupMatchSelectWidth={false}
    />
  );
}
