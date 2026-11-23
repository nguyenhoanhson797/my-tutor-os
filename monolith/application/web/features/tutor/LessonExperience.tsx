"use client";

import { useState } from "react";
import { PanelRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { LessonContextRail } from "@/features/player/LessonContextRail";
import { LessonLayout } from "@/features/player/LessonPlayer";
import { LessonSessionProvider, useLesson } from "@/features/player/useLessonSession";
import { OverlayPanel } from "@/shared/ui";
import { TutorTranscript } from "./TutorTranscript";
import styles from "./tutor.module.css";
import { useLessonSettings, type LessonSettingsModel } from "./useLessonSettings";

export type LessonMode = "lesson" | "tutor";

/**
 * The agentic lesson stage (mockup S3): the transcript keeps the chat column,
 * and the lesson's context docks to a rail at lg+ — a bottom sheet below that.
 * One session store underneath, so the Read face, the rail and the transcript
 * always agree on answers and progress.
 */
function AgenticLessonStage({
  onSwitchMode,
  settings,
}: {
  onSwitchMode: (mode: LessonMode, blockId?: string) => void;
  settings: LessonSettingsModel;
}) {
  const { t } = useTranslation();
  const { done, total } = useLesson();
  const [sheetOpen, setSheetOpen] = useState(false);

  return (
    <div className="mx-auto w-full max-w-[var(--layout-content-narrow)] lg:grid lg:grid-cols-with-rail lg:gap-6">
      <TutorTranscript
        onSwitchMode={onSwitchMode}
        settings={settings}
        contextTrigger={
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className={`${styles.chip} lg:hidden`}
          >
            <PanelRight size={14} aria-hidden="true" />
            {t("Lesson context")} · {done}/{total}
          </button>
        }
      />
      <aside aria-label={t("Lesson context")} className="hidden min-h-0 lg:block">
        <LessonContextRail className="h-full" />
      </aside>
      <OverlayPanel
        open={sheetOpen}
        placement="bottom"
        title={t("Lesson context")}
        onClose={() => setSheetOpen(false)}
      >
        <LessonContextRail />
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
        <AgenticLessonStage onSwitchMode={switchMode} settings={settings} />
      ) : (
        <LessonLayout onSwitchMode={() => switchMode("tutor")} />
      )}
    </LessonSessionProvider>
  );
}
