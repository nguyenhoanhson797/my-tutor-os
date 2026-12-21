"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Modal, type MenuProps } from "@/shared/ui/antd";
import Link from "next/link";
import {
  STUDIO_TABS,
  type StudioTab,
} from "@/features/studio/tabs";
import { StudioShell } from "@/features/product-shell/StudioShell";
import { useUiContext } from "@/features/platform/ui-context";
import { useOptionalPlatformSession } from "@/features/platform/identity/SessionProvider";
import { CourseActivityEntry } from "./course-build/CourseActivityEntry";
import { DraftStatusBanner } from "./DraftStatusBanner";
import { BuilderLayoutProvider, useBuilderLayout } from "./layout/BuilderLayout";
import { firstLessonId, StudioProvider } from "./StudioContext";
import { findLesson } from "./model";
import { DraftSaveError, useCourseDraft } from "./draft/useCourseDraft";
import { draftBlocked } from "./draftStatus";
import { issueHref } from "./publish";
import { usePublish } from "./usePublish";
import { StartLearningAfterPublish } from "./StartLearningAfterPublish";

/**
 * The two controls the bar carries only while the Builder tab is showing:
 * the lesson picker in the breadcrumb and the panel/focus buttons. They are the
 * builder's, so they are fetched with it instead of riding in this frame, which
 * every studio tab mounts (item 474 PR-B). Both are plain antd; the point is
 * that a non-builder tab has no reason to run builder code at all.
 */
const LessonSwitcher = dynamic(
  () => import("./builder/LessonSwitcher").then(module => module.LessonSwitcher),
  { ssr: false },
);
const BuilderBarControls = dynamic(
  () => import("./layout/BuilderBarControls").then(module => module.BuilderBarControls),
  { ssr: false },
);

export function tabFromPath(pathname: string | null): StudioTab {
  const candidate = (pathname ?? "").split("/").filter(Boolean).pop();
  return STUDIO_TABS.some(tab => tab.key === candidate) ? (candidate as StudioTab) : "course";
}

export interface StudioCourseShellProps {
  courseId: string;
  children: React.ReactNode;
}

/**
 * The course-scoped studio boundary. It remounts the frozen T2.1 hook when a
 * metadata PATCH or a reload needs a fresh revision; content edits never do.
 */
export function StudioCourseShell({ courseId, children }: StudioCourseShellProps) {
  const [generation, setGeneration] = useState(0);
  const [lessonId, setLessonId] = useState<string | null>(null);
  const [blockId, setBlockId] = useState<string | null>(null);
  const pathname = usePathname();
  const platform = useOptionalPlatformSession();
  const building = tabFromPath(pathname) === "builder";
  const reload = useCallback(() => {
    setBlockId(null);
    setGeneration(value => value + 1);
  }, []);

  return (
    // The panel state sits above the draft generation, so a reload keeps the
    // panels and focus mode exactly where the author left them.
    <BuilderLayoutProvider userId={platform?.session?.user?.id} active={building}>
      <StudioDraftShell
        key={generation}
        courseId={courseId}
        lessonId={lessonId}
        blockId={blockId}
        selectLesson={setLessonId}
        selectBlock={setBlockId}
        reload={reload}
      >
        {children}
      </StudioDraftShell>
    </BuilderLayoutProvider>
  );
}

function StudioDraftShell({
  courseId,
  lessonId,
  blockId,
  selectLesson,
  selectBlock,
  reload,
  children,
}: {
  courseId: string;
  lessonId: string | null;
  blockId: string | null;
  selectLesson: (lessonId: string | null) => void;
  selectBlock: (blockId: string | null) => void;
  reload: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const draft = useCourseDraft(courseId);
  // Publish readiness is compiled server-side (creator + verified email).
  const { context: uiContext } = useUiContext();
  const verified = uiContext?.capabilities.publish ?? false;
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const blocked = draftBlocked(draft.status);
  const { publish, issues, clearIssues, published } = usePublish({ courseId, draft, reload });
  const breadcrumb = findLesson(draft.content, lessonId);
  const activeTab = tabFromPath(pathname);
  // The builder owns the window: its panels, focus mode and lesson picker live in the bar.
  const building = activeTab === "builder";
  const { wide, focus, outlineOpen, settingsOpen, toggleOutline, toggleSettings, toggleFocus } =
    useBuilderLayout();
  const hasLessons = draft.content?.modules.some(module => module.lessons.length > 0) ?? false;

  useEffect(() => {
    if (!draft.content) return;
    const current = draft.content.modules.some(module =>
      module.lessons.some(lesson => lesson.id === lessonId),
    );
    if (!current) {
      selectBlock(null);
      selectLesson(firstLessonId(draft.content));
    }
  }, [draft.content, lessonId, selectBlock, selectLesson]);

  const save = async () => {
    if (blocked) {
      throw new Error(t("Resolve the draft status before saving."));
    }
    // flush rejects with DraftSaveError when the batch did not reach "saved",
    // so the shell only reports success for a real save.
    try {
      await draft.flush();
    } catch (caught) {
      if (caught instanceof DraftSaveError) {
        throw new Error(t("Could not save the draft."));
      }
      throw caught;
    }
    setLastSavedAt(new Date().toISOString());
  };

  // Below 1024px the panels are drawers with no permanent opener, so the bar's
  // overflow carries them (and focus mode on a phone).
  const builderMenu: MenuProps["items"] =
    building && !wide
      ? [
          { type: "divider" },
          {
            key: "toggle-outline",
            label: outlineOpen ? t("Hide block library") : t("Show block library"),
          },
          {
            key: "toggle-settings",
            label: settingsOpen ? t("Hide inspector") : t("Show inspector"),
          },
          { key: "toggle-focus", label: focus ? t("Exit focus mode") : t("Focus mode") },
        ]
      : [];

  function onOverflowAction(key: string): boolean {
    if (!building) return false;
    if (key === "toggle-outline") toggleOutline();
    else if (key === "toggle-settings") toggleSettings();
    else if (key === "toggle-focus") toggleFocus();
    else return false;
    return true;
  }

  // The studio bar is the only bar on every surface: the product top bar is
  // hidden, so its search and account destinations move into the overflow menu.
  return (
    <StudioProvider
      courseId={courseId}
      draft={draft}
      lessonId={lessonId}
      blockId={blockId}
      selectLesson={selectLesson}
      selectBlock={selectBlock}
      reload={reload}
      sync={draft.sync}
    >
      <StudioShell
        courseId={courseId}
        courseTitle={draft.content?.title || t("Untitled course")}
        moduleTitle={breadcrumb?.module.title ?? null}
        lessonTitle={breadcrumb?.lesson.title ?? null}
        breadcrumbSlot={
          building && hasLessons ? (
            <LessonSwitcher />
          ) : // The preview names the lesson being read; on a phone the course
          // link hides, so the same slot keeps the bar to one readable label
          // instead of three truncated crumbs.
          activeTab === "preview" && breadcrumb ? (
            <span className="block truncate font-label text-foreground">
              {breadcrumb.lesson.title}
            </span>
          ) : null
        }
        barControls={
          <>
            {/* The chromeless activity entry (item 273): the studio bar is the
                only bar on a course page, so the drawer entry lives here on
                every tab, not only where the build pill renders. */}
            <CourseActivityEntry courseId={courseId} />
            {building ? <BuilderBarControls /> : null}
          </>
        }
        overflowItems={builderMenu}
        onOverflowAction={onOverflowAction}
        globalHeaderHidden
        activeTab={activeTab}
        // The Preview is a lesson reader: edge-to-edge on a phone (the learner
        // route is), with the studio inset kept from md.
        contentClassName={activeTab === "preview" ? "p-0 md:p-6" : undefined}
        emailVerified={verified}
        savedAt={lastSavedAt}
        saveDisabled={blocked}
        canUndo={!blocked && draft.canUndo}
        canRedo={!blocked && draft.canRedo}
        onUndo={draft.undo}
        onRedo={draft.redo}
        validationError={
          blocked ? t("Resolve the draft status before publishing.") : null
        }
        onSave={save}
        onPublish={() => publish()}
      >
        {published ? (
          <div className="shrink-0 px-4 pt-3">
            <StartLearningAfterPublish courseId={courseId} releaseId={published.id} />
          </div>
        ) : null}
        {building ? (
          <div className="shrink-0 px-4 pt-3 empty:hidden">
            <DraftStatusBanner />
          </div>
        ) : activeTab === "preview" ? (
          // The preview body drops the studio padding on a phone; the status
          // banner keeps its own.
          <div className="px-4 md:px-0">
            <DraftStatusBanner />
          </div>
        ) : (
          <DraftStatusBanner />
        )}
        {children}
      </StudioShell>
      <Modal
        open={issues.length > 0}
        title={t("This draft is not ready to publish")}
        onCancel={clearIssues}
        footer={null}
      >
        <ul className="space-y-2">
          {issues.map((issue, index) => (
            <li key={`${issue.code}-${issue.path}-${index}`}>
              <Link
                href={issueHref(courseId, issue, draft.content)}
                className="text-brand-text underline underline-offset-2"
                onClick={clearIssues}
              >
                {issue.message}
              </Link>
            </li>
          ))}
        </ul>
      </Modal>
    </StudioProvider>
  );
}
