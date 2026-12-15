"use client";

import { useState } from "react";
import { PanelLeftClose, PanelLeftOpen, PanelRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { LessonContextRail } from "@/features/player/LessonContextRail";
import { LessonLayout } from "@/features/player/LessonPlayer";
import { LessonMap } from "@/features/player/LessonMap";
import { NotesPanel } from "@/features/player/NotesPanel";
import { LessonSessionProvider, useLesson } from "@/features/player/useLessonSession";
import { Button, OverlayPanel } from "@/shared/ui";
import { ChromelessActivityButton } from "@/shared/agent-activity/ChromelessActivityButton";
import { TutorTranscript } from "./TutorTranscript";
import styles from "./tutor.module.css";
import { useLessonSettings, type LessonSettingsModel } from "./useLessonSettings";

export type LessonMode = "lesson" | "tutor";

/**
 * The agentic lesson stage (mockup S3): the lesson map on the left, the
 * transcript in the centre and the notes rail on the right where the window has
 * room for all three. At 1024 the map and the transcript share the window and
 * the context moves into the "Lesson context" sheet; on a phone the transcript
 * is the page and both move into the sheet.
 *
 * The map is one component, `LessonMap`, used here and by the sheet, so the two
 * never tell different stories about the lesson.
 */
function AgenticLessonStage({
  onSwitchMode,
  settings,
  mode,
}: {
  onSwitchMode: (mode: LessonMode, blockId?: string) => void;
  settings: LessonSettingsModel;
  mode?: LessonMode;
}) {
  const { t } = useTranslation();
  const { done, total } = useLesson();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(true);

  return (
    <div
      className={`${styles.theme} flex h-full min-h-0 w-full overflow-hidden`}
    >
      {mapOpen ? (
        <aside
          id="guided-lesson-map"
          aria-label={t("Lesson map")}
          className="hidden min-h-0 w-studio-outline-width shrink-0 flex-col border-r border-border bg-card lg:flex"
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-border pl-3 pr-2">
            <h2 className="min-w-0 flex-1 truncate py-2.5 text-sm font-strong text-foreground">
              {t("Lesson map")}
            </h2>
            <Button
              type="text"
              aria-label={t("Hide lesson map")}
              aria-expanded
              aria-controls="guided-lesson-map"
              icon={<PanelLeftClose className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setMapOpen(false)}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <LessonMap mode={mode} />
          </div>
        </aside>
      ) : (
        <div className="hidden w-12 shrink-0 flex-col items-center gap-2 border-r border-border bg-card py-2 lg:flex">
          <Button
            type="text"
            aria-label={t("Show lesson map")}
            aria-expanded={false}
            aria-controls="guided-lesson-map"
            icon={<PanelLeftOpen className="h-4 w-4" aria-hidden="true" />}
            onClick={() => setMapOpen(true)}
          />
        </div>
      )}

      <TutorTranscript
        onSwitchMode={onSwitchMode}
        settings={settings}
        activityEntry={
          // The chromeless activity entry (item 273) on the Guided face too:
          // this face is the lesson default, and it has no LessonChrome bar.
          <ChromelessActivityButton request={{ scope: "session", id: "" }} />
        }
        mapToggle={
          <div className="hidden lg:inline-flex">
            <Button
              type="text"
              aria-label={mapOpen ? t("Hide lesson map") : t("Show lesson map")}
              aria-expanded={mapOpen}
              aria-controls={mapOpen ? "guided-lesson-map" : undefined}
              className="min-h-10 min-w-10"
              icon={
                mapOpen ? (
                  <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
                )
              }
              onClick={() => setMapOpen(open => !open)}
            />
          </div>
        }
        contextTrigger={
          <span className="2xl:hidden">
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              className={styles.chip}
            >
              <PanelRight size={14} aria-hidden="true" />
              {t("Lesson context")} · {done}/{total}
            </button>
          </span>
        }
      />

      <aside
        aria-label={t("Lesson context")}
        className="hidden min-h-0 w-tutor-drawer shrink-0 flex-col overflow-y-auto border-l border-border bg-card p-3 2xl:flex"
      >
        <NotesPanel />
      </aside>

      <OverlayPanel
        open={sheetOpen}
        placement="bottom"
        title={t("Lesson context")}
        onClose={() => setSheetOpen(false)}
      >
        <LessonContextRail mode={mode} />
      </OverlayPanel>
    </div>
  );
}

/**
 * Both faces of a lesson over one session store. The mode lives in component
 * state (not a server navigation), so switching keeps answers, the tutor thread
 * and the composer draft; the URL is kept in step with `replaceState`, so a
 * refresh or a shared link opens the same face.
 *
 * Which face opens first: an explicit `?mode=` for that visit, else the learner's
 * saved choice, else Guided. Switching in the page saves the choice; a `?mode=`
 * link never does. While the saved choice loads nothing is drawn, so neither
 * face flashes before the other.
 */
export function LessonExperience({
  enrollmentId,
  lessonId,
  initialMode,
}: {
  enrollmentId: string;
  lessonId: string;
  initialMode?: LessonMode;
}) {
  const { t } = useTranslation();
  const settings = useLessonSettings();
  const [chosen, setChosen] = useState<LessonMode | null>(initialMode ?? null);
  const mode = chosen ?? (settings.status === "loading" ? null : settings.view);
  // Only an explicit face (in the URL or chosen in the page) is carried on
  // outline links; the saved view still applies when the learner arrives bare.
  const linkMode = chosen ?? undefined;

  function switchMode(next: LessonMode, blockId?: string) {
    setChosen(next);
    void settings.save({ view: next });
    const url = new URL(window.location.href);
    url.searchParams.set("mode", next);
    url.hash = blockId ? `block-${blockId}` : "";
    window.history.replaceState(null, "", url.toString());
  }

  return (
    <LessonSessionProvider enrollmentId={enrollmentId} lessonId={lessonId}>
      {mode === null ? (
        <div className="grid h-tutor-viewport place-items-center">
          <p role="status" className="text-sm text-muted-foreground">
            {t("Loading…")}
          </p>
        </div>
      ) : mode === "tutor" ? (
        <AgenticLessonStage onSwitchMode={switchMode} settings={settings} mode={linkMode} />
      ) : (
        <LessonLayout onSwitchMode={() => switchMode("tutor")} mode={linkMode} />
      )}
    </LessonSessionProvider>
  );
}
