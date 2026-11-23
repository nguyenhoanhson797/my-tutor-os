"use client";

import { useTranslation } from "react-i18next";
import { InputNumber } from "@/shared/ui/antd";
import type { CourseContent, DraftLessonContent, LessonPatch } from "../draft/applyOps";
import { useStudio } from "../StudioContext";
import { TextField } from "../editors/fields";
import { DifficultySelect } from "./DifficultySelect";
import { ObjectivesEditor } from "./ObjectivesEditor";
import { PrerequisitePicker } from "./PrerequisitePicker";

export function LessonSettings({
  lesson,
  content,
}: {
  lesson: DraftLessonContent;
  content: CourseContent;
}) {
  const { t } = useTranslation();
  const { draft } = useStudio();

  function patch(patch: LessonPatch) {
    draft.dispatch([{ op: "update_lesson", id: lesson.id, patch }]);
  }

  return (
    <div className="space-y-4">
      <TextField
        label={t("Title")}
        value={lesson.title}
        onChange={title => patch({ title })}
      />
      <label className="block text-sm">
        <span className="mb-1 block font-label text-foreground">
          {t("Estimated time (minutes)")}
        </span>
        <InputNumber
          aria-label={t("Estimated time (minutes)")}
          min={1}
          max={100000}
          value={lesson.estimated_minutes ?? null}
          onChange={value => {
            if (typeof value === "number" && Number.isInteger(value) && value >= 1) {
              patch({ estimated_minutes: value });
            }
          }}
          className="w-full"
        />
      </label>
      <DifficultySelect
        value={lesson.difficulty}
        onChange={difficulty => patch({ difficulty })}
      />
      <ObjectivesEditor
        objectives={lesson.objectives ?? []}
        onChange={objectives => patch({ objectives })}
      />
      <PrerequisitePicker
        content={content}
        lessonId={lesson.id}
        value={lesson.prerequisites ?? []}
        onChange={prerequisites => patch({ prerequisites })}
      />
    </div>
  );
}
