"use client";

import { useTranslation } from "react-i18next";
import { Select } from "@/shared/ui/antd";
import type { CourseContent } from "../draft/applyOps";

export function PrerequisitePicker({
  content,
  lessonId,
  value,
  onChange,
}: {
  content: CourseContent;
  lessonId: string;
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const options = content.modules.flatMap(module => [
    { value: module.id, label: module.title },
    ...module.lessons
      .filter(lesson => lesson.id !== lessonId)
      .map(lesson => ({
        value: lesson.id,
        label: `${module.title} · ${lesson.title}`,
      })),
  ]);
  const known = new Set(options.map(option => option.value));
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-label text-foreground">{t("Prerequisites")}</span>
      <Select
        mode="multiple"
        aria-label={t("Prerequisites")}
        className="w-full"
        placeholder={t("Select earlier modules or lessons")}
        value={value.filter(id => known.has(id))}
        onChange={(ids: string[]) => onChange(ids)}
        options={options}
        optionFilterProp="label"
      />
    </label>
  );
}
