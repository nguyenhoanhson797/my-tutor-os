"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  ArrowRight,
  Maximize2,
  MessageCircle,
  Minimize2,
  MoreHorizontal,
  PanelLeft,
} from "lucide-react";

import {
  Button,
  iconButtonClass,
  LessonOrdinalChip,
  ProgressBar,
  Tooltip,
} from "@/shared/ui";
import { Dropdown, type MenuProps } from "@/shared/ui/antd";
import { SegmentedControl } from "@/shared/ui/controls";
import { SHORTCUTS } from "@/shared/ui/shortcuts";
import { ChromelessActivityButton } from "@/shared/agent-activity/ChromelessActivityButton";

import { useLessonLayout } from "@/shared/lesson/LessonLayoutContext";
import { useLesson } from "./useLessonSession";

function lessonHref(enrollmentId: string, lessonId: string): string {
  return `/learn/courses/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(lessonId)}`;
}

/**
 * The player's one compact bar: back to the course, course and lesson, the
 * lesson progress, previous/next, the Read/Guided switch and the panel and
 * focus toggles. The global top bar is not drawn on this route, so this bar is
 * the page's only chrome.
 *
 * It stays a single 48px row at every width. On a phone only the back link, the
 * lesson and the compact progress sit beside Read/Guided; lesson navigation,
 * the outline, the tutor and focus move into the overflow menu, the same
 * pattern the studio bar uses for its drawers.
 */
export function LessonChrome({ onSwitchMode }: { onSwitchMode?: () => void }) {
  const { t } = useTranslation();
  const menuButton = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const {
    enrollmentId,
    data,
    release,
    flatLessons,
    currentIndex,
    lessonNumber,
    lessonTotal,
    done,
    total,
  } = useLesson();
  const { outlineOpen, chatOpen, focus, toggleOutline, toggleChat, toggleFocus } =
    useLessonLayout();

  const courseTitle = release.status === "ready" ? release.data.title : "";
  const previous = flatLessons[currentIndex - 1];
  const next = flatLessons[currentIndex + 1];
  const progress = total ? Math.round((done / total) * 100) : 0;

  // A drawer returns focus to the control that opened it; from a menu that
  // control unmounts first, so hand focus back to the bar button.
  function openFromMenu(toggle: () => void) {
    menuButton.current?.focus();
    toggle();
  }

  // Items are dispatched from the menu's onClick (pointer and Enter, via
  // antd), and Space is handled here because rc-menu's menu item only binds
  // Enter. Each label marks its action so Space finds the item's key without
  // depending on the menu's internal ids.
  function runCompactAction(key: string) {
    if (key === "outline") openFromMenu(toggleOutline);
    else if (key === "tutor") openFromMenu(toggleChat);
    else if (key === "focus") openFromMenu(toggleFocus);
  }

  function onCompactMenuKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    const item = (event.target as HTMLElement | null)?.closest?.('[role="menuitem"]');
    if (!item || item.getAttribute("aria-disabled") === "true") return;
    const action = item.querySelector<HTMLElement>("[data-compact-action]")?.dataset.compactAction;
    if (!action) return;
    if (event.key === "Enter") {
      // rc-menu already ran menu onClick for Enter. Stop the browser's default
      // activation so it cannot click the control the action just focused
      // (Hide lesson outline closes the drawer; More actions reopens the menu).
      event.preventDefault();
      setMenuOpen(false);
      return;
    }
    if (event.key !== " " && event.key !== "Spacebar" && event.code !== "Space") return;
    event.preventDefault();
    event.stopPropagation();
    setMenuOpen(false);
    runCompactAction(action);
  }

  const compactItems: MenuProps["items"] = [
    {
      key: "previous",
      label: previous ? (
        <Link href={lessonHref(enrollmentId, previous.id)}>{t("Previous lesson")}</Link>
      ) : (
        t("Previous lesson")
      ),
      icon: <ArrowLeft size={16} aria-hidden="true" />,
      disabled: !previous,
      className: "min-h-10",
    },
    {
      key: "next",
      label: next ? (
        <Link href={lessonHref(enrollmentId, next.id)}>{t("Next lesson")}</Link>
      ) : (
        t("Next lesson")
      ),
      icon: <ArrowRight size={16} aria-hidden="true" />,
      disabled: !next,
      className: "min-h-10",
    },
    { type: "divider" },
    {
      key: "outline",
      label: (
        <span data-compact-action="outline">
          {outlineOpen ? t("Hide lesson outline") : t("Show lesson outline")}
        </span>
      ),
      icon: <PanelLeft size={16} aria-hidden="true" />,
      className: "min-h-10",
    },
    {
      key: "tutor",
      label: (
        <span data-compact-action="tutor">
          {chatOpen ? t("Hide tutor") : t("Show tutor")}
        </span>
      ),
      icon: <MessageCircle size={16} aria-hidden="true" />,
      className: "min-h-10",
    },
    {
      key: "focus",
      label: (
        <span data-compact-action="focus">
          {focus ? t("Exit focus mode") : t("Focus mode")}
        </span>
      ),
      icon: focus ? (
        <Minimize2 size={16} aria-hidden="true" />
      ) : (
        <Maximize2 size={16} aria-hidden="true" />
      ),
      className: "min-h-10",
    },
  ];

  return (
    <header className="shrink-0 border-b border-border bg-card">
      <div className="flex h-12 items-center gap-1.5 px-2 sm:px-3">
        <Tooltip label={t("Back to course")}>
          <Link
            href={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
            aria-label={t("Back to course")}
            className={iconButtonClass("md", "min-h-10 min-w-10")}
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </Link>
        </Tooltip>

        <nav aria-label={t("Breadcrumb")} className="min-w-0 flex-1">
          <ol className="flex min-w-0 items-center gap-1.5 text-sm">
            {courseTitle ? (
              <li className="hidden min-w-0 items-center gap-1.5 text-muted-foreground sm:flex">
                <span className="truncate">{courseTitle}</span>
                <span aria-hidden>/</span>
              </li>
            ) : null}
            <li className="min-w-0">
              <span aria-current="page" className="block truncate font-strong text-foreground">
                {data?.lesson.title}
              </span>
            </li>
          </ol>
        </nav>

        {/* The lesson's place in the course, then its block progress. The
            ordinal chip is the part that reads the same everywhere; the block
            sentence stays beside it, so nothing the learner already had is
            lost. On a phone the 48px bar has no width left for a second
            sentence, so the chip appears from sm and the lesson's own header
            card carries the same ordinal at every width. */}
        {lessonNumber > 0 ? (
          <LessonOrdinalChip
            number={lessonNumber}
            total={lessonTotal}
            className="hidden shrink-0 sm:inline-flex"
          />
        ) : null}
        <p className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
          <span className="tabular-nums lg:hidden">
            {done}/{total}
          </span>
          <span className="hidden lg:inline">
            {t("{{done}} of {{total}} blocks completed", { done, total })}
          </span>
        </p>
        <ProgressBar
          className="hidden w-20 shrink-0 lg:block"
          value={progress}
          label={t("Lesson progress")}
        />

        <div className="hidden shrink-0 items-center gap-1 lg:flex">
          <Tooltip label={t("Previous lesson")}>
            <Button
              type="text"
              aria-label={t("Previous lesson")}
              href={previous ? lessonHref(enrollmentId, previous.id) : undefined}
              disabled={!previous}
              icon={<ArrowLeft size={16} aria-hidden="true" />}
            />
          </Tooltip>
          <Tooltip label={t("Next lesson")}>
            <Button
              type="text"
              aria-label={t("Next lesson")}
              href={next ? lessonHref(enrollmentId, next.id) : undefined}
              disabled={!next}
              icon={<ArrowRight size={16} aria-hidden="true" />}
            />
          </Tooltip>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onSwitchMode ? (
            <SegmentedControl<"lesson" | "tutor">
              label={t("Lesson view")}
              value="lesson"
              className="min-h-10 [&_.ant-segmented-group]:h-10 [&_.ant-segmented-item]:h-10 [&_.ant-segmented-item-label]:h-10 [&_.ant-segmented-item-label]:leading-10"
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
            <div className="hidden items-center gap-1 lg:flex">
              <Tooltip
                label={outlineOpen ? t("Hide lesson outline") : t("Show lesson outline")}
              >
                <Button
                  type="text"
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
            </div>
          )}

          {/* The chromeless activity entry (item 273): this bar replaces the
              product top bar, so the drawer entry lives here. The player has
              no task id in context, so it opens the top bar's session-scoped
              view rather than inventing a task filter. */}
          <ChromelessActivityButton request={{ scope: "session", id: "" }} />

          <div className="hidden lg:inline-flex">
            <Tooltip
              label={focus ? t("Exit focus mode") : t("Focus mode")}
              shortcut={SHORTCUTS.lessonFocus}
            >
              <Button
                type="text"
                aria-label={t("Focus mode")}
                aria-pressed={focus}
                icon={focus ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
                onClick={toggleFocus}
              />
            </Tooltip>
          </div>

          <Dropdown
            open={menuOpen}
            onOpenChange={setMenuOpen}
            menu={{
              items: compactItems,
              onClick: ({ key }) => runCompactAction(key),
              onKeyDown: onCompactMenuKeyDown,
            }}
            trigger={["click"]}
            placement="bottomRight"
          >
            <Button
              ref={menuButton}
              type="text"
              aria-label={t("More actions")}
              className="min-h-10 min-w-10 lg:hidden"
              icon={<MoreHorizontal size={18} aria-hidden="true" />}
            />
          </Dropdown>
        </div>
      </div>
    </header>
  );
}
