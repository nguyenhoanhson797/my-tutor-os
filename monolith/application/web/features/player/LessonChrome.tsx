"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  ArrowRight,
  Maximize2,
  MessageCircle,
  Minimize2,
  PanelLeft,
} from "lucide-react";

import {
  Button,
  iconButtonClass,
  ProgressBar,
  SegmentedControl,
  Tooltip,
} from "@/shared/ui";
import { SHORTCUTS } from "@/shared/ui/shortcuts";

import { useLessonLayout } from "./LessonLayoutContext";
import { useLesson } from "./useLessonSession";

function lessonHref(enrollmentId: string, lessonId: string): string {
  return `/learn/courses/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(lessonId)}`;
}

/**
 * The player's one compact bar: back to the course, course and lesson, the
 * lesson progress, previous/next, the Read/Guided switch and the panel and
 * focus toggles. The global top bar is not drawn on this route, so this bar is
 * the page's only chrome.
 */
export function LessonChrome({ onSwitchMode }: { onSwitchMode?: () => void }) {
  const { t } = useTranslation();
  const {
    enrollmentId,
    data,
    release,
    flatLessons,
    currentIndex,
    done,
    total,
  } = useLesson();
  const { outlineOpen, chatOpen, focus, toggleOutline, toggleChat, toggleFocus } =
    useLessonLayout();

  const courseTitle = release.status === "ready" ? release.data.title : "";
  const previous = flatLessons[currentIndex - 1];
  const next = flatLessons[currentIndex + 1];
  const progress = total ? Math.round((done / total) * 100) : 0;

  return (
    <header className="shrink-0 border-b border-border bg-card">
      <div className="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 sm:px-3 md:h-12 md:flex-nowrap md:py-0">
        <Tooltip label={t("Back to course")}>
          <Link
            href={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
            aria-label={t("Back to course")}
            className={iconButtonClass()}
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </Link>
        </Tooltip>

        <nav aria-label={t("Breadcrumb")} className="min-w-0 flex-1">
          <ol className="flex min-w-0 flex-col items-start text-sm sm:flex-row sm:items-center sm:gap-1.5">
            {courseTitle ? (
              <li className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground sm:text-sm">
                <span className="truncate">{courseTitle}</span>
                <span aria-hidden className="hidden sm:inline">
                  /
                </span>
              </li>
            ) : null}
            <li className="min-w-0">
              <span aria-current="page" className="block truncate font-strong text-foreground">
                {data?.lesson.title}
              </span>
            </li>
          </ol>
        </nav>

        <div className="hidden shrink-0 items-center gap-2 lg:flex">
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {t("{{done}} of {{total}} blocks completed", { done, total })}
          </span>
          <ProgressBar className="w-20" value={progress} label={t("Lesson progress")} />
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Tooltip label={t("Previous lesson")}>
            <Button
              type="text"
              size="small"
              aria-label={t("Previous lesson")}
              href={previous ? lessonHref(enrollmentId, previous.id) : undefined}
              disabled={!previous}
              icon={<ArrowLeft size={16} aria-hidden="true" />}
            />
          </Tooltip>
          <Tooltip label={t("Next lesson")}>
            <Button
              type="text"
              size="small"
              aria-label={t("Next lesson")}
              href={next ? lessonHref(enrollmentId, next.id) : undefined}
              disabled={!next}
              icon={<ArrowRight size={16} aria-hidden="true" />}
            />
          </Tooltip>

          {onSwitchMode ? (
            <SegmentedControl<"lesson" | "tutor">
              label={t("Lesson view")}
              value="lesson"
              onChange={value => {
                if (value === "tutor") onSwitchMode();
              }}
              options={[
                { value: "lesson", label: t("Read") },
                { value: "tutor", label: t("Guided") },
              ]}
            />
          ) : null}

          {focus ? null : (
            <>
              <Tooltip
                label={outlineOpen ? t("Hide lesson outline") : t("Show lesson outline")}
              >
                <Button
                  type="text"
                  size="small"
                  aria-label={t("Lesson outline")}
                  aria-expanded={outlineOpen}
                  aria-controls={outlineOpen ? "lesson-outline" : undefined}
                  icon={<PanelLeft size={16} aria-hidden="true" />}
                  onClick={event => {
                    // A drawer returns focus here, including on browsers that do
                    // not focus a button on click.
                    event.currentTarget.focus();
                    toggleOutline();
                  }}
                />
              </Tooltip>
              <Tooltip label={chatOpen ? t("Hide tutor") : t("Show tutor")}>
                <Button
                  type="text"
                  size="small"
                  aria-label={t("Tutor panel")}
                  aria-expanded={chatOpen}
                  aria-controls={chatOpen ? "lesson-chat" : undefined}
                  icon={<MessageCircle size={16} aria-hidden="true" />}
                  onClick={event => {
                    event.currentTarget.focus();
                    toggleChat();
                  }}
                />
              </Tooltip>
            </>
          )}

          <Tooltip
            label={focus ? t("Exit focus mode") : t("Focus mode")}
            shortcut={SHORTCUTS.lessonFocus}
          >
            <Button
              type="text"
              size="small"
              aria-label={t("Focus mode")}
              aria-pressed={focus}
              icon={focus ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
              onClick={toggleFocus}
            />
          </Tooltip>
        </div>
      </div>
    </header>
  );
}
