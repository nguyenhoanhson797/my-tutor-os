"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { PanelLeftClose, PanelLeftOpen, PanelRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { LessonContextRail } from "@/features/player/LessonContextRail";
import { LessonMap } from "@/features/player/LessonMap";
import { NotesPanel } from "@/features/player/NotesPanel";
import { LessonSessionProvider, useLesson } from "@/features/player/useLessonSession";
import { Button, OverlayPanel } from "@/shared/ui";
import { ChromelessActivityButton } from "@/shared/agent-activity/ChromelessActivityButton";
import { TutorTranscript } from "./TutorTranscript";
import styles from "./tutor.module.css";
import { DEFAULT_VIEW, useLessonSettings, type LessonSettingsModel } from "./useLessonSettings";

export type LessonMode = "lesson" | "tutor";

/**
 * The Read face (the lesson document, its outline, the tutor dock) and its
 * player graph are a separate chunk. The Guided default never downloads it, and
 * so never downloads the Markdown renderer the lesson article draws with.
 */
const ReadFace = dynamic(() => import("@/features/player/LessonPlayer").then(m => m.LessonLayout), {
  ssr: false,
  loading: () => <FaceLoading />,
});

/**
 * The stand-in while the Read face's chunk arrives. It keeps the layout box and
 * tells a screen reader what is happening; the session store above it is already
 * mounted, so the face paints with its data rather than re-reading the lesson.
 */
function FaceLoading() {
  const { t } = useTranslation();
  return (
    <div className="grid h-tutor-viewport place-items-center">
      <p role="status" className="text-sm text-muted-foreground">
        {t("Loading…")}
      </p>
    </div>
  );
}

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
 * Which face opens first, and when:
 * - an explicit `?mode=` for that visit wins at once, without waiting;
 * - otherwise Guided paints at once. The lesson is never held behind
 *   `/lesson-settings`, and an outage can only leave the default face — no
 *   error and no blank page;
 * - a saved Read view replaces Guided when it arrives, unless the learner
 *   already picked a face in this visit; a saved Guided view changes nothing.
 *   Because Guided is already on screen, the default face is never flashed away
 *   from: the learner sees one face settle into their saved choice at most.
 *
 * Switching in the page saves the choice; a `?mode=` link never does.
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
  // The lesson's ids let the settings read ride the lesson bootstrap (item 472 slice 2);
  // without them it reads GET /lesson-settings as before.
  const settings = useLessonSettings(undefined, { enrollmentId, lessonId });
  const [chosen, setChosen] = useState<LessonMode | null>(initialMode ?? null);
  const pendingFocus = useRef<LessonMode | null>(null);
  // The learner's saved view, once /lesson-settings has answered. A pending or
  // failed read leaves it null, so the Guided default stays.
  const savedView = settings.status === "loading" ? null : settings.view;
  // What to paint: an explicit face, else the saved view, else Guided. Never
  // null: there is no blocking placeholder, and the default face is on screen
  // from mount.
  const mode: LessonMode = chosen ?? savedView ?? DEFAULT_VIEW;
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
    // The control the learner just used belongs to the face that unmounts, so
    // without this the browser drops focus to <body> and a keyboard or screen
    // reader user loses their place. The same switch in the new face keeps it.
    pendingFocus.current = next;
  }

  // Moves focus to the new face's own view switch, once that face has mounted.
  // The face may still be loading its chunk, so this probes for a few frames.
  useEffect(() => {
    const next = pendingFocus.current;
    if (!next) return;
    let attempts = 0;
    let frame = 0;
    const place = () => {
      const radio = document.querySelector<HTMLInputElement>(
        `input[type="radio"][value="${next}"]`,
      );
      if (radio) {
        pendingFocus.current = null;
        radio.focus();
        return;
      }
      if (attempts >= 120) return; // ~2s at 60fps: give up quietly, never trap focus
      attempts += 1;
      frame = requestAnimationFrame(place);
    };
    frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [mode]);

  return (
    <LessonSessionProvider enrollmentId={enrollmentId} lessonId={lessonId}>
      {mode === "tutor" ? (
        <AgenticLessonStage onSwitchMode={switchMode} settings={settings} mode={linkMode} />
      ) : (
        <ReadFace onSwitchMode={() => switchMode("tutor")} mode={linkMode} />
      )}
    </LessonSessionProvider>
  );
}
