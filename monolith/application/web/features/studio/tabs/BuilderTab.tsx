"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { CourseBuildStrip } from "../course-build/CourseBuildStrip";
import { BlockCanvas } from "../canvas/BlockCanvas";
import { InspectorPanel } from "../builder/InspectorPanel";
import { BlockLibrary } from "../builder/BlockLibrary";
import { LessonSwitcher } from "../builder/LessonSwitcher";
import { OutlineTree } from "../outline/OutlineTree";
import { useStudio } from "../StudioContext";
import { RichTextFormatProvider } from "../toolbar/format-context";
import { useUiContext } from "@/features/platform/ui-context";

type LibraryTab = "library" | "structure";

/**
 * The builder workspace, block-first (`.domain-ui-plan/01-scope.md`): the Block
 * Library is the default left column, the learner-faithful canvas sits in the
 * middle and the block-settings inspector on the right. Course structure stays
 * one tab away in the same column (module/lesson editing has no other surface
 * yet), and the lesson switch above the canvas picks the lesson under edit.
 * All rails live inside the canvas drag context, so drag-to-canvas keeps
 * working.
 */
export function BuilderTab() {
  const { t } = useTranslation();
  const searchParams = useSearchParams();
  const { draft, selectLesson, selectBlock, courseId, sync } = useStudio();
  const { context: uiContext } = useUiContext();
  const [leftTab, setLeftTab] = useState<LibraryTab>("library");
  const requestedLesson = searchParams.get("lesson");
  const requestedBlock = searchParams.get("block");

  useEffect(() => {
    if (!draft.content) return;
    if (requestedLesson) {
      const known = draft.content.modules.some(module =>
        module.lessons.some(lesson => lesson.id === requestedLesson),
      );
      if (known) selectLesson(requestedLesson);
    }
    if (requestedBlock) selectBlock(requestedBlock);
  }, [draft.content, requestedBlock, requestedLesson, selectBlock, selectLesson]);

  const leftRail = (
    <div className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label={t("Builder panel")} className="flex shrink-0 gap-4 border-b border-border px-3 pt-2">
        {(
          [
            ["library", "Block Library"],
            ["structure", "Structure"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={leftTab === key}
            onClick={() => setLeftTab(key)}
            className={
              leftTab === key
                ? "-mb-px inline-flex items-center border-b-2 border-brand-text py-1.5 text-xs font-strong text-brand-text"
                : "-mb-px inline-flex items-center border-b-2 border-transparent py-1.5 text-xs font-label text-muted-foreground transition-colors hover:text-foreground"
            }
          >
            {t(label)}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        {leftTab === "library" ? (
          <BlockLibrary agentAvailable={uiContext?.capabilities.agent.available ?? false} />
        ) : (
          <div className="h-full overflow-y-auto p-3">
            <OutlineTree />
          </div>
        )}
      </div>
    </div>
  );

  return (
    <RichTextFormatProvider>
      {searchParams.get("agent") === "1" ? (
        <p className="shrink-0 border-b border-dashed border-border bg-card px-4 py-2 text-xs text-muted-foreground">
          {t("The agent panel arrives with the AI builder. The query flag is already routed.")}
        </p>
      ) : null}
      <CourseBuildStrip courseId={courseId} onLessonCommitted={sync} />
      <div className="flex shrink-0 items-center gap-2 border-b border-border bg-card px-4 py-2">
        <span className="shrink-0 text-xs font-strong uppercase tracking-wide text-muted-foreground">
          {t("Lesson")}
        </span>
        <LessonSwitcher />
      </div>
      <BlockCanvas leftRail={leftRail} rightRail={<InspectorPanel />} />
    </RichTextFormatProvider>
  );
}
