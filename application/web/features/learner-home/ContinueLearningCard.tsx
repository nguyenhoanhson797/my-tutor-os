"use client";

import Link from "next/link";
import {
  ArrowRight,
  ClipboardCheck,
  Layers,
  ListChecks,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AccessibleCourse } from "@/features/platform/explore/access";
import { Badge, CoverArt, ProgressBar } from "@/shared/ui";

import { buildContinueModel } from "./dashboard-model";
import { HomePanel, PanelEmpty, PanelError, PanelLoading } from "./panel";
import type { EnrollmentSummaryView, PanelState } from "./types";

const primary =
  "inline-flex h-9 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-control bg-[var(--ink)] px-4 text-sm font-semibold text-[var(--ink-foreground)] transition hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]";
const secondary =
  "inline-flex h-9 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-control border border-border bg-card px-4 text-sm font-medium text-foreground transition hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function ContinueLearningCard({
  state,
  courses,
}: {
  state: PanelState<EnrollmentSummaryView[]>;
  courses: AccessibleCourse[] | null;
}) {
  const { t } = useTranslation();
  const model = state.status === "ready" ? buildContinueModel(state.data, courses) : null;
  const countText = (count: number, singular: string, plural: string) =>
    t(count === 1 ? singular : plural, { count });

  return (
    <HomePanel title={t("Continue learning")} className="flex h-full flex-col">
      {state.status === "loading" ? <PanelLoading /> : null}
      {state.status === "error" ? (
        <PanelError message={t("Your course progress could not be loaded.")} />
      ) : null}
      {state.status === "ready" && !model ? (
        <PanelEmpty message={t("No course in progress yet.")} />
      ) : null}
      {model ? (
        <>
          <div className="flex gap-4">
            <div className="h-[112px] w-[112px] shrink-0 overflow-hidden rounded-lg border border-border">
              <CoverArt
                seed={model.enrollment.course_id}
                title={model.title || t("Your course")}
              />
            </div>
            <div className="min-w-0 pt-1">
              <Badge tone={model.completed ? "success" : "info"} dot>
                {model.completed ? t("Completed") : t("In progress")}
              </Badge>
              <h3 className="mt-2 line-clamp-2 text-lg font-bold leading-6 tracking-tight text-foreground">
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
                {countText(model.enrollment.counts.modules, "{{count}} module", "{{count}} modules")}
              </dd>
            </div>
            <div className="flex items-center gap-1">
              <ListChecks size={14} aria-hidden="true" className="shrink-0" />
              <dt className="sr-only">{t("Lessons")}</dt>
              <dd className="whitespace-nowrap">
                {countText(model.enrollment.counts.lessons, "{{count}} lesson", "{{count}} lessons")}
              </dd>
            </div>
            <div className="flex items-center gap-1">
              <ClipboardCheck size={14} aria-hidden="true" className="shrink-0" />
              <dt className="sr-only">{t("Assessments")}</dt>
              <dd className="whitespace-nowrap">
                {countText(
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
