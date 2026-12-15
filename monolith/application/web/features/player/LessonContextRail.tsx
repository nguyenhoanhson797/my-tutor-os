"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { SegmentedControl } from "@/shared/ui/controls";

import { type LessonLinkMode } from "./lessonLinks";
import { LessonMap } from "./LessonMap";
import { NotesPanel } from "./NotesPanel";

type RailTab = "outline" | "notes";

/**
 * The lesson's secondary context, beside the agentic transcript (mockup S3):
 * the lesson map with this lesson's blocks and their real completion state, and
 * the same notes panel the reading face uses. Nothing here is invented —
 * unrevealed blocks show as pending.
 *
 * The outline tab is the same `LessonMap` the Guided face's left column uses,
 * so the drawer and the column never disagree.
 */
export function LessonContextRail({
  className = "",
  mode,
}: {
  className?: string;
  mode?: LessonLinkMode;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<RailTab>("outline");

  return (
    <div className={`flex min-h-0 flex-col gap-4 ${className}`}>
      <SegmentedControl<RailTab>
        label={t("Lesson context")}
        value={tab}
        onChange={setTab}
        block
        options={[
          { value: "outline", label: t("Outline") },
          { value: "notes", label: t("Notes") },
        ]}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-0.5">
        {tab === "outline" ? <LessonMap mode={mode} /> : <NotesPanel />}
      </div>
    </div>
  );
}
