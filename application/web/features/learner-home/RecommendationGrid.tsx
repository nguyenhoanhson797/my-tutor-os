"use client";

import Link from "next/link";
import { ArrowRight, Sparkles, Star } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge, Card, CoverArt } from "@/shared/ui";
import type { AccessibleCourse } from "@/features/platform/explore/access";

import { buildRecommendationCards } from "./dashboard-model";
import type { EnrollmentSummaryView, LessonIndex, PanelState, RecommendationView } from "./types";
import { HomePanel } from "./panel";

export function RecommendationGrid({
  state,
  courses,
  enrollments,
  lessonIndex,
  ratings,
  excludeRef,
}: {
  state: PanelState<RecommendationView[]>;
  courses: AccessibleCourse[] | null;
  enrollments: EnrollmentSummaryView[] | null;
  lessonIndex: LessonIndex;
  /** Public catalog ratings keyed by release id; courses without a listing are absent. */
  ratings?: Record<string, { avg: number | null; count: number }>;
  excludeRef?: string;
}) {
  const { t } = useTranslation();
  const visible =
    state.status === "ready"
      ? state.data.filter(item => item.ref !== excludeRef)
      : [];
  const cards = buildRecommendationCards(visible, courses, enrollments, lessonIndex);
  if (cards.length === 0) return null;

  return (
    <HomePanel
      title={t("Recommended for you")}
      icon={<Sparkles size={17} />}
      iconTone="violet"
      extra={
        <Link
          href="/discover"
          className="inline-flex items-center gap-1 text-sm font-medium text-brand-text hover:underline"
        >
          {t("Explore all courses")}
          <ArrowRight size={15} aria-hidden="true" />
        </Link>
      }
    >
      <p className="-mt-1 mb-3.5 text-sm text-muted-foreground">
        {t("Based on your goals, progress and knowledge gaps.")}
      </p>
      <ul className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(item => {
          const kindLabel =
            item.kind === "course"
              ? t("Recommended")
              : item.kind === "lesson"
                ? t("Continue")
                : t("Review");
          const title =
            item.title ||
            (item.kind === "course" ? t("Course") : t("Lesson"));
          const creator = item.course?.creator_display_name ?? null;
          // The card is always a course (lesson recs resolve to their course),
          // so the meta row describes the course inventory, as in the mockup.
          const meta = [
            creator,
            item.course ? t("{{count}} modules", { count: item.course.module_count }) : null,
          ];
          const rating = item.course?.release_id
            ? ratings?.[item.course.release_id]
            : undefined;
          return (
            <li key={item.key} className="list-none">
              <Card interactive className="flex h-full flex-col overflow-hidden">
                <div className="relative aspect-[16/9] w-full overflow-hidden bg-muted">
                  <CoverArt seed={item.seed} title={title} />
                  <Badge
                    tone={item.kind === "review" ? "violet" : "info"}
                    className="absolute left-2.5 top-2.5 shadow-card"
                  >
                    {kindLabel}
                  </Badge>
                </div>
                <div className="flex flex-1 flex-col p-3.5">
                  <h3 className="line-clamp-2 text-sm font-bold leading-5 text-foreground">{title}</h3>
                  {meta.filter(Boolean).length > 0 ? (
                    <p className="mt-1 truncate text-xs text-muted-foreground">
                      {meta.filter(Boolean).join(" · ")}
                    </p>
                  ) : null}
                  {rating && rating.avg != null && rating.count > 0 ? (
                    <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-foreground">
                      <Star
                        size={13}
                        aria-hidden="true"
                        className="fill-[color:var(--color-star)] text-[color:var(--color-star)]"
                      />
                      {rating.avg.toFixed(1)}
                      <span className="font-normal text-muted-foreground">({rating.count})</span>
                    </p>
                  ) : null}
                  <div className="mt-auto pt-3">
                    <Link
                      href={item.href}
                      className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-control border border-border bg-card px-3 text-sm font-semibold text-foreground transition hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {item.kind === "course" ? t("View course") : t("Open")}
                      <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
    </HomePanel>
  );
}
