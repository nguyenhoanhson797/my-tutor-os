"use client";

import { useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PanelLeftOpen, PanelRightOpen } from "lucide-react";

import { Button } from "@/shared/ui";
import { useDrawerFocus } from "@/shared/ui/useDrawerFocus";

import { LessonLayoutProvider, useLessonLayout } from "./LessonLayoutContext";

const OUTLINE_PANEL =
  "absolute inset-y-0 left-0 z-30 flex min-h-0 w-block-drawer flex-col border-r border-border bg-card shadow-raised lg:static lg:w-studio-outline-width lg:shadow-none";
const CHAT_PANEL =
  "absolute inset-y-0 right-0 z-30 flex min-h-0 w-tutor-drawer flex-col border-l border-border bg-card shadow-raised 2xl:static 2xl:w-tutor-drawer 2xl:shadow-none";
const OUTLINE_RAIL = "hidden w-12 shrink-0 flex-col items-center gap-2 bg-card py-2 lg:flex";
const CHAT_RAIL = "hidden w-12 shrink-0 flex-col items-center gap-2 bg-card py-2 2xl:flex";
const SCRIM = "absolute inset-0 z-20 bg-overlay";

/**
 * One overlay panel in the lesson stage. It is a column at the wide
 * breakpoints and an overlay drawer below them; only the drawer form moves
 * focus into the panel and returns it to the opener when it closes.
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
  children: ReactNode;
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

export interface LessonFrameProps {
  /** Bar above the stage; the learner player's compact bar. */
  chrome?: ReactNode;
  /** The outline panel body. Without it there is no outline panel or rail. */
  outline?: ReactNode;
  /** The tutor panel body. Without it there is no tutor panel or rail. */
  tutor?: ReactNode;
  /** The lesson column. */
  children: ReactNode;
  /**
   * `main` on the lesson route, which owns no other landmark; `div` inside a
   * page that already has one (the studio shell).
   */
  contentAs?: "main" | "div";
}

/**
 * The lesson stage: the outline on the left, the lesson in the middle and the
 * tutor on the right. The outline is a fixed column from 1024px and an overlay
 * drawer below it; the tutor is a column from 1440px. This is the one frame for
 * every surface that reads a lesson, so the builder's Preview cannot drift from
 * the learner route.
 *
 * Focus mode hides both panels; each column keeps its own scroller, so opening
 * or closing a panel never resets the reading position.
 */
export function LessonFrame({ chrome, outline, tutor, children, contentAs = "main" }: LessonFrameProps) {
  return (
    <LessonLayoutProvider>
      <LessonFrameBody chrome={chrome} outline={outline} tutor={tutor} contentAs={contentAs}>
        {children}
      </LessonFrameBody>
    </LessonLayoutProvider>
  );
}

function LessonFrameBody({
  chrome,
  outline,
  tutor,
  children,
  contentAs,
}: LessonFrameProps) {
  const { t } = useTranslation();
  const { outlineOpen, chatOpen, focus, outlineDrawer, chatDrawer, toggleOutline, toggleChat } =
    useLessonLayout();

  const content = (
    <>
      {outline ? (
        !focus && outlineOpen ? (
          <>
            <div aria-hidden="true" className={`${SCRIM} lg:hidden`} onClick={toggleOutline} />
            <LessonPanel
              id="lesson-outline"
              label={t("Lesson outline")}
              drawer={outlineDrawer}
              className={OUTLINE_PANEL}
            >
              {outline}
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
        ) : null
      ) : null}

      {contentAs === "main" ? (
        <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
      ) : (
        <div className="min-w-0 flex-1 overflow-y-auto">{children}</div>
      )}

      {tutor ? (
        !focus && chatOpen ? (
          <>
            <div aria-hidden="true" className={`${SCRIM} 2xl:hidden`} onClick={toggleChat} />
            <LessonPanel
              id="lesson-chat"
              label={t("Tutor panel")}
              drawer={chatDrawer}
              className={CHAT_PANEL}
            >
              {tutor}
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
        ) : null
      ) : null}
    </>
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      {chrome}
      <div className="relative flex min-h-0 flex-1">{content}</div>
    </div>
  );
}
