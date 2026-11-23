"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { App, Dropdown, Tooltip, type MenuProps } from "@/shared/ui/antd";
import { Button, iconButtonClass } from "@/shared/ui";
import {
  ArrowLeft,
  BookOpen,
  MoreHorizontal,
  Redo2,
  Undo2,
} from "lucide-react";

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
  children: React.ReactNode;
}

/**
 * Course-scoped studio chrome inside the one product shell: back, title, draft
 * state, section tabs and publish actions above the three-pane workspace. This
 * is Learn's edit mode for a course you own; the top bar above it stays the
 * shell's.
 */
export function StudioShell({
  courseId,
  courseTitle,
  moduleTitle = null,
  lessonTitle = null,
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
  children,
}: StudioShellProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const { message } = App.useApp();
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
    ...(onSave
      ? [{ key: "save", label: t("Save draft"), disabled: saveDisabled } as const]
      : []),
    ...overflowItems,
    { type: "divider" },
    { key: "new-course", label: t("Create course") },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-border bg-card">
        <div className="flex min-h-16 flex-wrap items-center gap-x-3 gap-y-0 px-4 sm:px-6">
          <Tooltip title={t("Back to My Courses")}>
            <Link
              href="/learn/courses"
              aria-label={t("Back to My Courses")}
              className={iconButtonClass()}
            >
              <ArrowLeft size={18} aria-hidden />
            </Link>
          </Tooltip>

          <span className="hidden h-control w-control shrink-0 items-center justify-center rounded-control bg-gradient-brand text-brand-foreground shadow-card sm:flex">
            <BookOpen size={18} aria-hidden />
          </span>

          <div className="min-w-0 max-w-studio-header md:my-3 md:max-w-studio-header-md">
            <nav aria-label={t("Breadcrumb")}>
              <ol className="flex min-w-0 items-center gap-1.5 text-sm">
                <li className="min-w-0 truncate">
                  <Link
                    href={`${base}/course`}
                    className="text-size-base font-strong text-foreground hover:text-brand-text"
                  >
                    {courseTitle}
                  </Link>
                </li>
                {trail.map((title, index) => (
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
                ))}
              </ol>
            </nav>
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <span>{t("Draft")}</span>
              {draftState ? (
                <>
                  <span aria-hidden>·</span>
                  <span>{draftState}</span>
                </>
              ) : null}
            </span>
          </div>

          <nav
            aria-label={t("Course sections")}
            className="order-last -mx-4 w-[calc(100%+var(--micro-page-inset))] overflow-x-auto border-t border-border px-4 sm:-mx-6 sm:w-[calc(100%+var(--micro-page-inset-sm))] sm:px-6"
          >
            <div className="flex h-10 items-stretch gap-1">
              {STUDIO_TABS.map(tab => {
                const active = tab.key === activeTab;
                return (
                  <Link
                    key={tab.key}
                    href={`${base}/${tab.key}`}
                    aria-current={active ? "page" : undefined}
                    className={
                      active
                        ? "inline-flex shrink-0 items-center border-b-2 border-brand-text px-3 text-sm font-strong text-brand-text"
                        : "inline-flex shrink-0 items-center border-b-2 border-transparent px-3 text-sm font-label text-muted-foreground transition-colors hover:text-foreground"
                    }
                  >
                    {t(tab.label)}
                  </Link>
                );
              })}
            </div>
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-1.5 md:my-3">
            <span className="hidden items-center gap-1.5 sm:flex">
              <Tooltip title={t("Undo")}>
                <Button
                  type="text"
                  aria-label={t("Undo")}
                  disabled={!canUndo || saveDisabled}
                  icon={<Undo2 size={16} aria-hidden />}
                  onClick={onUndo}
                />
              </Tooltip>
              <Tooltip title={t("Redo")}>
                <Button
                  type="text"
                  aria-label={t("Redo")}
                  disabled={!canRedo || saveDisabled}
                  icon={<Redo2 size={16} aria-hidden />}
                  onClick={onRedo}
                />
              </Tooltip>
            </span>
            <span className="mx-1 hidden h-5 w-px bg-border sm:block" aria-hidden />
            {onSave ? (
              <Button
                variant="outline"
                className="hidden md:inline-flex"
                onClick={() => void save()}
                disabled={saveDisabled}
              >
                {t("Save")}
              </Button>
            ) : null}
            {publishBlockedReason ? (
              <Tooltip title={publishBlockedReason}>
                <span>
                  <Button type="primary" disabled>
                    {t("Publish")}
                  </Button>
                </span>
              </Tooltip>
            ) : (
              <Button type="primary" onClick={onPublish}>
                {t("Publish")}
              </Button>
            )}
            <Dropdown
              menu={{
                items: courseMenu,
                onClick: ({ key }) => {
                  if (key === "save") void save();
                  else if (key === "new-course") router.push("/learn/courses?new=1");
                  else router.push(`${base}/${key}`);
                },
              }}
              trigger={["click"]}
            >
              <Button type="text" aria-label={t("More actions")} icon={<MoreHorizontal size={16} />} />
            </Dropdown>
          </div>
        </div>
      </header>

      <div
        className={
          activeTab === "builder"
            ? "flex min-h-0 flex-1 flex-col overflow-hidden"
            : "min-h-0 flex-1 overflow-y-auto p-4 md:p-6"
        }
      >
        {(activeTab !== "builder" || lessonTitle === null) && activeLabel ? (
          <h1 className="sr-only">{t(activeLabel)}</h1>
        ) : null}
        {children}
      </div>
    </div>
  );
}
