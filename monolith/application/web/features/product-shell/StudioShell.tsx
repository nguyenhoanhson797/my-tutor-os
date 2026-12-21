"use client";

import { useRef, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { App, Dropdown, Tooltip, type MenuProps } from "@/shared/ui/antd";
import { Button, cn, iconButtonClass } from "@/shared/ui";
import { ArrowLeft, MoreHorizontal } from "lucide-react";

import { STUDIO_TABS, type StudioTab } from "@/features/studio/tabs";

export { STUDIO_TABS, type StudioTab } from "@/features/studio/tabs";

const MINUTE = 60_000;

function subscribeToMinute(callback: () => void) {
  const id = setInterval(callback, MINUTE);
  return () => clearInterval(id);
}

function currentMinute() {
  return Math.floor(Date.now() / MINUTE);
}

function serverMinute() {
  return 0;
}

export interface StudioShellProps {
  courseId: string;
  courseTitle: string;
  /** Module and lesson shown in the breadcrumb, when the builder has one selected. */
  moduleTitle?: string | null;
  lessonTitle?: string | null;
  /** Replaces the module/lesson crumbs, e.g. the builder's lesson picker. */
  breadcrumbSlot?: ReactNode;
  /** Extra controls in the bar, e.g. the builder's panel and focus toggles. */
  barControls?: ReactNode;
  activeTab: StudioTab;
  /** Pass the compiled `capabilities.publish` — never a role name. */
  emailVerified: boolean;
  /** Draft validation message, or null when the draft passes. */
  validationError?: string | null;
  /** When the last save completed, or null when the draft was never saved. */
  savedAt?: string | null;
  /** True while the draft cannot accept another batch (invalid/conflict/error). */
  saveDisabled?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onSave?: () => void | Promise<void>;
  onPublish?: () => void;
  overflowItems?: MenuProps["items"];
  /**
   * Handles a menu key the page owns (panel toggles, focus, …). Return true to
   * stop the default navigation for that key.
   */
  onOverflowAction?: (key: string) => boolean;
  /**
   * The global top bar is not drawn on this page, so its account and search
   * destinations are listed in the overflow menu instead.
   */
  globalHeaderHidden?: boolean;
  /**
   * Extra classes for the scrolling body below the bar. The Preview passes its
   * own padding: it is a lesson reader and must sit edge-to-edge on a phone,
   * like the learner route.
   */
  contentClassName?: string;
  children: React.ReactNode;
}

/** The compact switch between the four course surfaces, inline in the bar. */
function SectionTabs({
  activeTab,
  base,
  label,
  ariaLabel,
}: {
  activeTab: StudioTab;
  base: string;
  label: (key: string) => string;
  ariaLabel: string;
}) {
  return (
    <nav
      aria-label={ariaLabel}
      className="hidden shrink-0 items-center gap-0.5 rounded-control border border-border bg-muted p-0.5 lg:flex"
    >
      {STUDIO_TABS.map(tab => {
        const active = tab.key === activeTab;
        return (
          <Link
            key={tab.key}
            href={`${base}/${tab.key}`}
            aria-current={active ? "page" : undefined}
            className={
              active
                ? "inline-flex h-7 items-center rounded-control bg-card px-2.5 text-xs font-strong text-foreground shadow-control"
                : "inline-flex h-7 items-center rounded-control px-2.5 text-xs font-label text-muted-foreground transition-colors hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
            }
          >
            {label(tab.label)}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Course-scoped studio chrome inside the one product shell: a single line with
 * back, the course and lesson, the compact section switch, the save state and
 * one primary action. Everything that used to have its own row (history,
 * panels, focus, navigation, account) folds into the overflow menu, so the
 * builder, course, settings and preview screens share one header.
 */
export function StudioShell({
  courseId,
  courseTitle,
  moduleTitle = null,
  lessonTitle = null,
  breadcrumbSlot = null,
  barControls = null,
  activeTab,
  emailVerified,
  validationError = null,
  savedAt = null,
  saveDisabled = false,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onSave,
  onPublish,
  overflowItems = [],
  onOverflowAction,
  globalHeaderHidden = false,
  contentClassName,
  children,
}: StudioShellProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const { message } = App.useApp();
  const menuButton = useRef<HTMLButtonElement>(null);
  const base = `/create/courses/${encodeURIComponent(courseId)}`;
  const nowMinute = useSyncExternalStore(subscribeToMinute, currentMinute, serverMinute);
  const savedMinutes =
    savedAt === null
      ? null
      : Math.max(0, nowMinute - Math.floor(new Date(savedAt).getTime() / MINUTE));
  const draftState =
    savedMinutes === null ? null : t("Last saved {{minutes}} minutes ago", { minutes: savedMinutes });
  const publishBlockedReason =
    emailVerified !== true ? t("Verify your email to publish.") : validationError;
  const trail = [moduleTitle, lessonTitle].filter((title): title is string => !!title);
  const activeLabel = STUDIO_TABS.find(tab => tab.key === activeTab)?.label;

  async function save() {
    try {
      await onSave?.();
      message.success(t("Draft saved"));
    } catch (caught) {
      message.error(
        caught instanceof Error && caught.message ? caught.message : t("Could not save the draft."),
      );
    }
  }

  const courseMenu: MenuProps["items"] = [
    { key: "course", label: t("Course details") },
    { key: "builder", label: t("Builder") },
    { key: "settings", label: t("Course settings") },
    { key: "preview", label: t("Preview lesson") },
    { type: "divider" },
    ...(onUndo
      ? [
          {
            key: "undo",
            label: t("Undo"),
            disabled: !canUndo || saveDisabled,
          } as const,
        ]
      : []),
    ...(onRedo
      ? [
          {
            key: "redo",
            label: t("Redo"),
            disabled: !canRedo || saveDisabled,
          } as const,
        ]
      : []),
    ...(onSave
      ? [{ key: "save", label: t("Save draft"), disabled: saveDisabled } as const]
      : []),
    ...overflowItems,
    ...(globalHeaderHidden
      ? [
          { type: "divider" } as const,
          { key: "search", label: t("Search the marketplace") },
          { key: "account", label: t("Account") },
          { key: "settings-app", label: t("Settings") },
          { key: "notifications", label: t("Notifications") },
        ]
      : []),
    { type: "divider" },
    { key: "new-course", label: t("Create course") },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-border bg-card">
        <div className="flex h-12 items-center gap-1.5 px-2 sm:px-3">
          <Tooltip title={t("Back to My Courses")}>
            <Link
              href="/learn/courses"
              aria-label={t("Back to My Courses")}
              className={iconButtonClass("md", "min-h-10 min-w-10")}
            >
              <ArrowLeft size={18} aria-hidden />
            </Link>
          </Tooltip>

          <nav
            aria-label={t("Breadcrumb")}
            className="flex min-w-0 flex-1 items-center gap-1.5"
          >
            <ol className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">
              <li
                className={`min-w-0 max-w-lesson-switcher truncate ${
                  breadcrumbSlot ? "hidden sm:block" : ""
                }`}
              >
                <Link
                  href={`${base}/course`}
                  className="font-strong text-foreground hover:text-brand-text"
                >
                  {courseTitle}
                </Link>
              </li>
              {breadcrumbSlot ? (
                <li className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
                  <span aria-hidden className="hidden sm:inline">
                    /
                  </span>
                  <div className="min-w-0 flex-1 sm:max-w-lesson-switcher-wide">
                    {breadcrumbSlot}
                  </div>
                </li>
              ) : (
                trail.map((title, index) => (
                  <li
                    key={`${index}-${title}`}
                    className="flex min-w-0 items-center gap-1.5 text-muted-foreground"
                  >
                    <span aria-hidden>/</span>
                    <span
                      className="truncate"
                      aria-current={index === trail.length - 1 ? "page" : undefined}
                    >
                      {title}
                    </span>
                  </li>
                ))
              )}
            </ol>
          </nav>

          <SectionTabs
            activeTab={activeTab}
            base={base}
            label={key => t(key)}
            ariaLabel={t("Course sections")}
          />

          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
            <span className="mr-1 hidden text-xs text-muted-foreground xl:inline">
              {draftState ? draftState : t("Draft")}
            </span>
            {barControls}
            {publishBlockedReason ? (
              <Tooltip title={publishBlockedReason}>
                <span className="inline-flex">
                  <Button type="primary" className="min-h-10 sm:min-h-0" disabled>
                    {t("Publish")}
                  </Button>
                </span>
              </Tooltip>
            ) : (
              <Button type="primary" className="min-h-10 sm:min-h-0" onClick={onPublish}>
                {t("Publish")}
              </Button>
            )}
            <Dropdown
              placement="bottomRight"
              menu={{
                items: courseMenu,
                onClick: ({ key }) => {
                  if (onOverflowAction?.(key)) {
                    // A drawer returns focus to the control that opened it; from
                    // the overflow menu that control is this bar button.
                    menuButton.current?.focus();
                    return;
                  }
                  if (key === "save") void save();
                  else if (key === "undo") onUndo?.();
                  else if (key === "redo") onRedo?.();
                  else if (key === "new-course") router.push("/learn/courses?new=1");
                  else if (key === "search") router.push("/search");
                  else if (key === "account") router.push("/account");
                  else if (key === "settings-app") router.push("/settings");
                  else if (key === "notifications") router.push("/notifications");
                  else router.push(`${base}/${key}`);
                },
              }}
              trigger={["click"]}
            >
              <Button
                ref={menuButton}
                type="text"
                className="min-h-10 min-w-10"
                aria-label={t("More actions")}
                icon={<MoreHorizontal size={16} />}
              />
            </Dropdown>
          </div>
        </div>
      </header>

      <div
        className={cn(
          activeTab === "builder"
            ? "flex min-h-0 flex-1 flex-col overflow-hidden"
            : "min-h-0 flex-1 overflow-y-auto p-4 md:p-6",
          activeTab !== "builder" && contentClassName,
        )}
      >
        {(activeTab !== "builder" || lessonTitle === null) && activeLabel ? (
          <h1 className="sr-only">{t(activeLabel)}</h1>
        ) : null}
        {children}
      </div>
    </div>
  );
}
