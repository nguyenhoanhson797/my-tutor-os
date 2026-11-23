"use client";

import { useTranslation } from "react-i18next";
import { Select } from "@/shared/ui/antd";
import type { CourseLevel } from "../draft/applyOps";

export function DifficultySelect({
  value,
  onChange,
}: {
  value: CourseLevel | null | undefined;
  onChange: (value: CourseLevel | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-label text-foreground">{t("Difficulty")}</span>
      <Select
        aria-label={t("Difficulty")}
        className="w-full"
        value={value ?? "none"}
        onChange={next => onChange(next === "none" ? null : (next as CourseLevel))}
        options={[
          { value: "none", label: t("Not set") },
          { value: "beginner", label: t("Beginner") },
          { value: "intermediate", label: t("Intermediate") },
          { value: "advanced", label: t("Advanced") },
        ]}
      />
    </label>
  );
}
