"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { ChevronDown, Map as MapIcon } from "lucide-react";

import { LessonOutline, OutlineProgressMarker } from "@/shared/ui";
import { cn } from "@/shared/ui/styles";

import { lessonHref, type LessonLinkMode } from "./lessonLinks";
import { activeGroupKey, buildLessonMap, type LessonMapGroup } from "./lessonMapModel";
import { useLessonPrefetch } from "./useLessonPrefetch";
import { useLesson } from "./useLessonSession";

function groupKey(group: LessonMapGroup): string {
  return group.id ?? "start";
}

/**
 * The learner's lesson map: the course outline with the open lesson expanded
 * into the blocks grouped by heading. The same component is the Guided face's
 * left column and the body of the "Lesson context" drawer, so there is one
 * navigation model, not two.
 *
 * Groups start collapsed except the one holding the block in view. Rows keep
 * the real completion state: done, in progress, or not started.
 */
export function LessonMap({
  className = "",
  mode,
}: {
  className?: string;
  mode?: LessonLinkMode;
}) {
  const { t } = useTranslation();
  const {
    enrollmentId,
    lessonId,
    blocks,
    outlineModules,
    completedIds,
    visibleBlockId,
    blockTypeLabel,
  } = useLesson();
  const [openOverrides, setOpenOverrides] = useState<Record<string, boolean>>({});
  // The map is a course outline too: hovering a lesson row warms that lesson's bootstrap.
  const prefetch = useLessonPrefetch(enrollmentId, lessonId).handlersFor;

  const groups = useMemo(
    () => buildLessonMap({ blocks, typeLabel: blockTypeLabel, startLabel: t("Lesson start") }),
    [blocks, blockTypeLabel, t],
  );
  const completed = useMemo(() => new Set(completedIds), [completedIds]);
  const active = activeGroupKey(groups, visibleBlockId);

  function isOpen(group: LessonMapGroup): boolean {
    const key = groupKey(group);
    return openOverrides[key] ?? key === active;
  }

  function toggle(group: LessonMapGroup) {
    const key = groupKey(group);
    setOpenOverrides(current => ({ ...current, [key]: !(current[key] ?? key === active) }));
  }

  return (
    <div className={cn("min-w-0", className)}>
      <LessonOutline
        modules={outlineModules}
        selectedLessonId={lessonId}
        hrefForLesson={id => lessonHref(enrollmentId, id, mode)}
        linkHandlersForLesson={id => (id === lessonId ? undefined : prefetch(id))}
        showHeading={false}
        detailForLesson={id => {
          if (id !== lessonId || groups.length === 0) return null;
          return (
            <div className="mt-1 space-y-0.5">
              {groups.map(group => {
                const key = groupKey(group);
                const open = isOpen(group);
                const listId = `lesson-map-${key}`;
                return (
                  <div key={key}>
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={listId}
                      onClick={() => toggle(group)}
                      className="flex min-h-control w-full items-center gap-1 rounded-control px-1 text-left text-size-xs font-label text-muted-foreground transition hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-0 lg:py-1"
                    >
                      <ChevronDown
                        size={13}
                        aria-hidden="true"
                        className={cn("shrink-0 transition-transform", !open && "-rotate-90")}
                      />
                      <span className="min-w-0 flex-1 truncate" title={group.title}>
                        {group.title}
                      </span>
                      <span className="shrink-0 tabular-nums">{group.rows.length}</span>
                    </button>
                    {open ? (
                      <ol id={listId} className="ml-2 space-y-0.5 border-l border-border pl-2">
                        {group.rows.map(row => {
                          const done = completed.has(row.blockId);
                          const current = row.blockId === visibleBlockId;
                          return (
                            <li
                              key={row.blockId}
                              aria-current={current ? "step" : undefined}
                              className={cn(
                                "flex min-h-control items-center gap-1.5 px-1 text-size-xs lg:min-h-0 lg:py-0.5",
                                current
                                  ? "font-strong text-foreground"
                                  : "text-muted-foreground",
                              )}
                            >
                              {done ? (
                                <OutlineProgressMarker state="done" />
                              ) : current ? (
                                <OutlineProgressMarker state="current" />
                              ) : (
                                <OutlineProgressMarker state="todo" />
                              )}
                              <span className="min-w-0 truncate" title={row.label}>
                                {row.label}
                              </span>
                              <span className="sr-only">
                                {done
                                  ? t("Completed")
                                  : current
                                    ? t("In progress")
                                    : t("Not started")}
                              </span>
                            </li>
                          );
                        })}
                      </ol>
                    ) : null}
                  </div>
                );
              })}
            </div>
          );
        }}
      />
      <Link
        href={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
        className="mt-3 inline-flex min-h-control items-center gap-1.5 px-1 text-sm font-label text-brand-text hover:underline lg:min-h-0"
      >
        <MapIcon size={15} aria-hidden="true" />
        {t("Course map")}
      </Link>
    </div>
  );
}
