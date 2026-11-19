"use client";

import Link from "next/link";
import {
  ArrowRight,
  ClipboardCheck,
  Layers,
  ListChecks,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AccessibleCourse } from "@/shared/contracts/access";
import { countText } from "@/shared/i18n/count";
import { Badge, buttonClass, CoverArt, ProgressBar } from "@/shared/ui";

import { buildContinueModel } from "./dashboard-model";
import { HomePanel, PanelEmpty, PanelError, PanelLoading } from "./panel";
import type { EnrollmentSummaryView, PanelState } from "./types";

const primary = buttonClass({ variant: "ink" }, "flex-1");
const secondary = buttonClass({ variant: "secondary" }, "flex-1");

export function ContinueLearningCard({
  state,
  courses,
  quiet = false,
  stretch = true,
}: {
  state: PanelState<EnrollmentSummaryView[]>;
  courses: AccessibleCourse[] | null;
  /** The agentic home coalesces panel errors into one page banner. */
  quiet?: boolean;
  /**
   * Fill the grid cell (the first-run card row). In the context rail the card
   * must take its content height instead, or an empty state becomes a tall card.
   */
  stretch?: boolean;
}) {
  const { t } = useTranslation();
  const model = state.status === "ready" ? buildContinueModel(state.data, courses) : null;

  return (
    <HomePanel
      title={t("Continue learning")}
      className={`flex flex-col${stretch ? " h-full" : ""}`}
    >
      {state.status === "loading" ? <PanelLoading /> : null}
      {state.status === "error" && !quiet ? (
        <PanelError message={t("Your course progress could not be loaded.")} />
      ) : null}
      {state.status === "ready" && !model ? (
        <PanelEmpty message={t("No course in progress yet.")} />
      ) : null}
      {model ? (
        <>
          <div className="flex gap-4">
            <div className="size-thumbnail shrink-0 overflow-hidden rounded-control border border-border">
              <CoverArt
                seed={model.enrollment.course_id}
                title={model.title || t("Your course")}
              />
            </div>
            <div className="min-w-0 pt-1">
              <Badge tone={model.completed ? "success" : "info"} dot>
                {model.completed ? t("Completed") : t("In progress")}
              </Badge>
              <h3 className="mt-2 line-clamp-2 text-lg font-heading leading-6 tracking-tight text-foreground">
                {model.title || t("Your course")}
              </h3>
              {model.moduleTitle ? (
                <p className="mt-1 line-clamp-1 text-sm text-muted-foreground">
                  {model.moduleTitle}
                </p>
              ) : null}
            </div>
          </div>

          <div className="mt-3.5">
            <p className="mb-1.5 text-right text-xs text-muted-foreground">
              {t("{{percent}}% complete", { percent: model.percent })}
            </p>
            <ProgressBar
              value={model.percent}
              tone="success"
              label={t("Course progress")}
            />
          </div>

          {/* Wraps when the two nowrap buttons do not fit the card, instead of spilling out of it. */}
          <div className="mt-3.5 flex flex-wrap gap-2">
            {model.lessonHref ? (
              <Link href={model.lessonHref} className={primary}>
                {t("Continue lesson")}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            ) : null}
            <Link href={model.courseHref} className={model.lessonHref ? secondary : primary}>
              {model.completed ? t("View completed course") : t("View course")}
            </Link>
          </div>

          {/* Wraps onto a second line in a narrow card rather than spilling past it. */}
          <dl className="mt-auto flex flex-wrap gap-x-3 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
            <div className="flex items-center gap-1">
              <Layers size={14} aria-hidden="true" className="shrink-0" />
              <dt className="sr-only">{t("Modules")}</dt>
              <dd className="whitespace-nowrap">
                {countText(t, model.enrollment.counts.modules, "{{count}} module", "{{count}} modules")}
              </dd>
            </div>
            <div className="flex items-center gap-1">
              <ListChecks size={14} aria-hidden="true" className="shrink-0" />
              <dt className="sr-only">{t("Lessons")}</dt>
              <dd className="whitespace-nowrap">
                {countText(t, model.enrollment.counts.lessons, "{{count}} lesson", "{{count}} lessons")}
              </dd>
            </div>
            <div className="flex items-center gap-1">
              <ClipboardCheck size={14} aria-hidden="true" className="shrink-0" />
              <dt className="sr-only">{t("Assessments")}</dt>
              <dd className="whitespace-nowrap">
                {countText(
                  t,
                  model.enrollment.counts.assessments,
                  "{{count}} assessment",
                  "{{count}} assessments",
                )}
              </dd>
            </div>
          </dl>
        </>
      ) : null}
    </HomePanel>
  );
}
