"use client";

import { useSyncedState } from "../useSyncedState";
import { useTranslation } from "react-i18next";
import { Select, Switch } from "@/shared/ui/antd";
import type { AuthorBlock } from "@/features/platform/contracts";
import { isQuiz } from "../model";
import { useStudio } from "../StudioContext";

const DEFAULT_COMPLETION = { mode: "view" as const, required: false };

export function BlockSettings({ block }: { block: AuthorBlock }) {
  const { t } = useTranslation();
  const { draft } = useStudio();
  const [completion, setCompletion] = useSyncedState(
    block.completionPolicy ?? DEFAULT_COMPLETION,
  );

  function update(next: AuthorBlock) {
    draft.dispatch([{ op: "update_block", id: block.id, block: next }]);
  }

  const modeOptions = [
    { value: "view", label: t("Viewed") },
    { value: "manual", label: t("Mark complete manually") },
    ...(isQuiz(block.type) ? [{ value: "answer", label: t("Answered correctly") }] : []),
  ];

  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold text-[var(--foreground)]">{t("Block settings")}</h3>
      <label className="block text-sm">
        <span className="mb-1 block font-medium text-[var(--foreground)]">{t("Visibility")}</span>
        <Select
          aria-label={t("Visibility")}
          className="w-full"
          value={block.visibility ?? "learner"}
          onChange={visibility => update({ ...block, visibility } as AuthorBlock)}
          options={[
            { value: "learner", label: t("Learner visible") },
            { value: "instructor", label: t("Instructor only") },
          ]}
        />
      </label>
      <label className="block text-sm">
        <span className="mb-1 block font-medium text-[var(--foreground)]">
          {t("Completion mode")}
        </span>
        <Select
          aria-label={t("Completion mode")}
          className="w-full"
          value={completion.mode}
          onChange={mode => {
            const next = { mode, required: completion.required };
            setCompletion(next);
            update({ ...block, completionPolicy: next } as AuthorBlock);
          }}
          options={modeOptions}
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <Switch
          aria-label={t("Required")}
          checked={completion.required}
          onChange={required => {
            const next = { mode: completion.mode, required };
            setCompletion(next);
            update({ ...block, completionPolicy: next } as AuthorBlock);
          }}
        />
        {t("Required to complete the lesson")}
      </label>
    </div>
  );
}
