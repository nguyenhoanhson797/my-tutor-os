"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button, StatusChip } from "@/shared/ui";
import { BuildingCoursePanel, BUILD_STATUS_LABEL, BUILD_STATUS_TONE } from "./BuildingCoursePanel";
import { useCourseBuild } from "./useCourseBuild";

export interface ProposalBuildProps {
  courseId: string;
  taskId: string;
  /** Called when the panel starts a new build (a retry), so the card follows the new task. */
  onTaskChange?: (taskId: string) => void;
}

/**
 * The build line an accepted create-course card shows: "Building your course..." with the build's
 * status. It opens the full panel in the chat (the compact variant: agents, progress, cancel and
 * retry). The line polls only while the build runs, through the same hook the builder uses.
 */
export function ProposalBuild({ courseId, taskId, onTaskChange }: ProposalBuildProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const controller = useCourseBuild(courseId, taskId, onTaskChange);
  const { status } = controller.state;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          aria-expanded={open}
          onClick={() => setOpen(value => !value)}
          icon={open ? <ChevronUp aria-hidden className="size-4" /> : <ChevronDown aria-hidden className="size-4" />}
        >
          {t("Building your course...")}
        </Button>
        <StatusChip tone={BUILD_STATUS_TONE[status]}>{t(BUILD_STATUS_LABEL[status])}</StatusChip>
      </div>
      {open ? <BuildingCoursePanel controller={controller} variant="chat" /> : null}
    </div>
  );
}
