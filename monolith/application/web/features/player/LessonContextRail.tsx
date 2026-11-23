"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Circle, Map as MapIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SegmentedControl } from "@/shared/ui";

import { NotesPanel } from "./NotesPanel";
import { useLesson } from "./useLessonSession";

type RailTab = "outline" | "notes";

/** A block's honest label: its heading text when it has one, else its type. */
function blockLabel(
  block: { type: string; data: Record<string, unknown> },
  typeLabel: (type: string) => string,
): string {
  return block.type === "heading" && typeof block.data.text === "string" && block.data.text.trim()
    ? block.data.text.trim()
    : typeLabel(block.type);
}

/**
 * The lesson's secondary context, docked beside the agentic transcript (mockup
 * S3): the outline of the course with this lesson's blocks and their real
 * completion state, the course map link, and the same notes panel the reading
 * face uses. Nothing here is invented — unrevealed blocks show as pending.
 */
export function LessonContextRail({ className = "" }: { className?: string }) {
  const { t } = useTranslation();
  const session = useLesson();
  const [tab, setTab] = useState<RailTab>("outline");
  const {
    enrollmentId,
    blocks,
    flatLessons,
    currentIndex,
    completedIds,
    visibleBlockId,
    blockTypeLabel,
  } = session;
  const completed = new Set(completedIds);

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
        {tab === "outline" ? (
          <>
            <nav aria-label={t("Course outline")}>
              <ol className="space-y-1.5">
                {flatLessons.map((lesson, index) => {
                  const current = index === currentIndex;
                  return (
                    <li key={lesson.id}>
                      {current ? (
                        <p className="rounded-control bg-brand-soft px-2.5 py-1.5 text-sm font-strong text-brand-soft-foreground">
                          {lesson.title}
                        </p>
                      ) : (
                        <Link
                          href={`/learn/courses/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(lesson.id)}`}
                          className="block rounded-control px-2.5 py-1.5 text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground"
                        >
                          {lesson.title}
                        </Link>
                      )}
                      {current && blocks.length > 0 ? (
                        <ol className="mt-1 space-y-1 border-l border-border pl-3">
                          {blocks.map(block => {
                            const done = completed.has(block.id);
                            const active = block.id === visibleBlockId;
                            return (
                              <li
                                key={block.id}
                                className={`flex items-center gap-1.5 px-1 text-xs ${
                                  done
                                    ? "text-muted-foreground"
                                    : active
                                      ? "font-strong text-foreground"
                                      : "text-muted-foreground"
                                }`}
                              >
                                {done ? (
                                  <Check size={12} aria-hidden className="shrink-0 text-success" />
                                ) : active ? (
                                  <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-brand" />
                                ) : (
                                  <Circle size={10} aria-hidden className="shrink-0" />
                                )}
                                <span className="min-w-0 truncate">{blockLabel(block, blockTypeLabel)}</span>
                              </li>
                            );
                          })}
                        </ol>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            </nav>
            <Link
              href={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
              className="inline-flex items-center gap-1.5 text-sm font-label text-brand-text hover:underline"
            >
              <MapIcon size={15} aria-hidden="true" />
              {t("Course map")}
            </Link>
          </>
        ) : (
          <NotesPanel />
        )}
      </div>
    </div>
  );
}