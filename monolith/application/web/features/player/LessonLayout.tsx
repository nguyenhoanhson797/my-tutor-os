"use client";

import { useRef } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { ArrowLeft, PanelLeftOpen, PanelRightOpen } from "lucide-react";

import { Button, InlineAlert, Skeleton } from "@/shared/ui";

import { LessonArticle } from "./LessonArticle";
import { LessonChrome } from "./LessonChrome";
import { LessonLayoutProvider, useLessonLayout } from "./LessonLayoutContext";
import { LessonOutlinePanel } from "./LessonOutlinePanel";
import { TutorDock } from "./TutorDock";
import { useDrawerFocus } from "./useDrawerFocus";
import { useLesson } from "./useLessonSession";

const OUTLINE_PANEL =
  "absolute inset-y-0 left-0 z-30 flex min-h-0 w-block-drawer flex-col border-r border-border bg-card shadow-raised lg:static lg:w-studio-outline-width lg:shadow-none";
const CHAT_PANEL =
  "absolute inset-y-0 right-0 z-30 flex min-h-0 w-tutor-drawer flex-col border-l border-border bg-card shadow-raised 2xl:static 2xl:w-tutor-drawer 2xl:shadow-none";
const OUTLINE_RAIL = "hidden w-12 shrink-0 flex-col items-center gap-2 bg-card py-2 lg:flex";
const CHAT_RAIL = "hidden w-12 shrink-0 flex-col items-center gap-2 bg-card py-2 2xl:flex";
const SCRIM = "absolute inset-0 z-20 bg-overlay";

/**
 * One overlay panel in the player. It is a column at the wide breakpoints and
 * an overlay drawer below them; only the drawer form moves focus into the
 * panel and returns it to the opener when it closes.
 */
function LessonPanel({
  id,
  label,
  drawer,
  className,
  children,
}: {
  id: string;
  label: string;
  drawer: boolean;
  className: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  useDrawerFocus(ref, drawer);
  return (
    <aside
      ref={ref}
      id={id}
      aria-label={label}
      role={drawer ? "dialog" : undefined}
      aria-modal={drawer ? true : undefined}
      tabIndex={drawer ? -1 : undefined}
      className={className}
    >
      {children}
    </aside>
  );
}

/**
 * The learner lesson player: a compact bar, a collapsible outline on the left,
 * the lesson in the middle and the tutor on the right. Focus mode hides both
 * panels; the lesson column keeps one scroller, so opening or closing a panel
 * never resets the reading position.
 */
export function LessonLayout({
  onSwitchMode,
  a2uiEnabled = false,
}: {
  onSwitchMode?: () => void;
  /** Draws a2ui fences in the tutor dock (MYTUTOROS_A2UI, read on the server). */
  a2uiEnabled?: boolean;
}) {
  return (
    <LessonLayoutProvider>
      <LessonPlayerFrame onSwitchMode={onSwitchMode} a2uiEnabled={a2uiEnabled} />
    </LessonLayoutProvider>
  );
}

function LessonPlayerFrame({
  onSwitchMode,
  a2uiEnabled,
}: {
  onSwitchMode?: () => void;
  a2uiEnabled: boolean;
}) {
  const { t } = useTranslation();
  const session = useLesson();
  const { outlineOpen, chatOpen, focus, outlineDrawer, chatDrawer, toggleOutline, toggleChat } =
    useLessonLayout();
  const { enrollmentId, status } = session;

  if (status === "loading") {
    return (
      <div role="status" aria-label={t("Loading…")} className="p-4 md:p-6">
        <Skeleton className="h-7 w-64" />
        <div className="mt-6 space-y-3">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
    );
  }

  if (status === "error" || !session.data) {
    return (
      <div className="p-4 md:p-6">
        <Link
          href={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
          className="inline-flex items-center gap-1.5 text-sm text-brand-text hover:underline"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          {t("Back to course")}
        </Link>
        <InlineAlert
          appearance="surface"
          tone="danger"
          className="mt-4 rounded-control bg-destructive-surface p-3 text-sm text-destructive-soft-foreground"
        >
          {t("Lesson could not be loaded.")}
        </InlineAlert>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <LessonChrome onSwitchMode={onSwitchMode} />

      <div className="relative flex min-h-0 flex-1">
        {!focus && outlineOpen ? (
          <>
            <div aria-hidden="true" className={`${SCRIM} lg:hidden`} onClick={toggleOutline} />
            <LessonPanel
              id="lesson-outline"
              label={t("Lesson outline")}
              drawer={outlineDrawer}
              className={OUTLINE_PANEL}
            >
              <LessonOutlinePanel onClose={toggleOutline} />
            </LessonPanel>
          </>
        ) : !focus ? (
          <div className={`${OUTLINE_RAIL} border-r border-border`}>
            <Button
              type="text"
              aria-label={t("Show lesson outline")}
              aria-expanded={false}
              icon={<PanelLeftOpen className="h-4 w-4" aria-hidden="true" />}
              onClick={event => {
                event.currentTarget.focus();
                toggleOutline();
              }}
            />
          </div>
        ) : null}

        <main className="min-w-0 flex-1 overflow-y-auto">
          <LessonArticle />
        </main>

        {!focus && chatOpen ? (
          <>
            <div aria-hidden="true" className={`${SCRIM} 2xl:hidden`} onClick={toggleChat} />
            <LessonPanel
              id="lesson-chat"
              label={t("Tutor panel")}
              drawer={chatDrawer}
              className={CHAT_PANEL}
            >
              <TutorDock framed={false} a2ui={a2uiEnabled} onClose={toggleChat} />
            </LessonPanel>
          </>
        ) : !focus ? (
          <div className={`${CHAT_RAIL} border-l border-border`}>
            <Button
              type="text"
              aria-label={t("Show tutor")}
              aria-expanded={false}
              icon={<PanelRightOpen className="h-4 w-4" aria-hidden="true" />}
              onClick={event => {
                event.currentTarget.focus();
                toggleChat();
              }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
