"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { PanelLeftClose } from "lucide-react";
import { Button } from "@/shared/ui/antd";
import { CourseBuildStrip } from "../course-build/CourseBuildStrip";
import { CanvasDnd } from "../canvas/CanvasDnd";
import { InspectorPanel } from "./InspectorPanel";
import { BlockLibrary } from "./BlockLibrary";
import { OutlineTree } from "../outline/OutlineTree";
import { useStudio } from "../StudioContext";
import { RichTextFormatProvider } from "../toolbar/format-context";
import { useDraftHistoryShortcuts } from "../draft/useDraftHistoryShortcuts";
import { useBuilderLayout } from "../layout/BuilderLayout";
import { useUiContext } from "@/features/platform/ui-context";

type LibraryTab = "library" | "structure";

/**
 * The builder workspace, block-first (`.domain-ui-plan/01-scope.md`): the Block
 * Library is the default left column, the learner-faithful canvas sits in the
 * middle and the block-settings inspector on the right. Course structure stays
 * one tab away in the same column (module/lesson editing has no other surface
 * yet). The lesson is picked in the studio bar's breadcrumb. All rails live inside
 * the canvas drag context, so drag-to-canvas keeps working.
 *
 * Everything this file imports (BlockNote, dnd-kit, the inspector and the
 * outline) is builder-only, which is what makes it the one chunk the studio
 * defers: `StudioTabView` loads it with `next/dynamic`, so Course, Settings and
 * Preview never ship it.
 */
export function BuilderTab() {
  const { t } = useTranslation();
  const searchParams = useSearchParams();
  const { draft, selectLesson, selectBlock, courseId, sync } = useStudio();
  const { context: uiContext } = useUiContext();
  const { outlineOpen, focus, toggleOutline, openSettings } = useBuilderLayout();
  useDraftHistoryShortcuts();
  const [leftTab, setLeftTab] = useState<LibraryTab>("library");
  const requestedLesson = searchParams.get("lesson");
  const requestedBlock = searchParams.get("block");
  // `?agent=1` is the course dialog's "Create with AI": it opens the inspector on AI Assist.
  const agentRequested = searchParams.get("agent") === "1";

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

  // The flag asks for a panel the layout may have closed (or, below 1440px, never opened).
  useEffect(() => {
    if (!agentRequested) return;
    openSettings();
  }, [agentRequested, openSettings]);

  const leftRail = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border pl-3 pr-2">
        <div role="tablist" aria-label={t("Builder panel")} className="flex min-w-0 flex-1 gap-4 pt-2">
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
                  ? "-mb-px inline-flex min-h-control items-center border-b-2 border-brand-text py-1.5 text-xs font-strong text-brand-text lg:min-h-0"
                  : "-mb-px inline-flex min-h-control items-center border-b-2 border-transparent py-1.5 text-xs font-label text-muted-foreground transition-colors hover:text-foreground lg:min-h-0"
              }
            >
              {t(label)}
            </button>
          ))}
        </div>
        <Button
          type="text"
          size="small"
          className="min-h-control min-w-control lg:min-h-0 lg:min-w-0"
          aria-label={t("Hide block library")}
          aria-expanded={outlineOpen}
          aria-controls="builder-outline"
          icon={<PanelLeftClose className="h-4 w-4" aria-hidden="true" />}
          onClick={toggleOutline}
        />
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
      {/* Kept mounted in focus mode, so the build keeps its open details and its progress stream. */}
      <div hidden={focus}>
        <CourseBuildStrip courseId={courseId} onLessonCommitted={sync} />
      </div>
      <CanvasDnd
        leftRail={leftRail}
        rightRail={<InspectorPanel initialSection={agentRequested ? "assist" : "settings"} />}
      />
    </RichTextFormatProvider>
  );
}
