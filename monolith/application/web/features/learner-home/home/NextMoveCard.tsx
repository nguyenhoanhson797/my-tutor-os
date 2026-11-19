"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { buttonClass } from "@/shared/ui";

import type { ContinueModel } from "../dashboard-model";

/**
 * The single primary move (mockup S1): one brand-tinted card with the next
 * lesson and exactly two destinations — continue in the guided lesson, or
 * open its reading view. The hrefs are the same the dashboard always used.
 */
export function NextMoveCard({ model }: { model: ContinueModel }) {
  const { t } = useTranslation();
  const meta = [model.title, model.moduleTitle].filter(Boolean).join(" · ");

  return (
    <div className="rounded-card border border-brand-soft-border bg-brand-soft p-4">
      <p className="font-mono text-micro uppercase tracking-wide text-brand-soft-foreground">
        {t("Up next")}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-strong text-foreground">
            {model.lessonTitle ?? model.title}
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {meta ? `${meta} · ` : ""}
            {t("{{percent}}% complete", { percent: model.percent })}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {model.lessonHref ? (
            <>
              <Link
                href={model.lessonHref}
                className={buttonClass({ variant: "primary", size: "sm" })}
              >
                {t("Continue lesson")}
                <ArrowRight size={15} aria-hidden />
              </Link>
              <Link
                href={`${model.lessonHref}?mode=lesson`}
                className={buttonClass({ variant: "secondary", size: "sm" })}
              >
                {t("Read lesson")}
              </Link>
            </>
          ) : (
            <Link
              href={model.courseHref}
              className={buttonClass({ variant: "secondary", size: "sm" })}
            >
              {model.completed ? t("View completed course") : t("View course")}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}