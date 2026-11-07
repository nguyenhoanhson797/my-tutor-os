"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { LessonLayout } from "@/features/player/LessonPlayer";
import { LessonSessionProvider } from "@/features/player/useLessonSession";
import { TutorTranscript } from "./TutorTranscript";
import { useLessonSettings } from "./useLessonSettings";

export type LessonMode = "lesson" | "tutor";

/**
 * Both faces of a lesson over one session store. The mode lives in component
 * state (not a server navigation), so switching keeps answers, the tutor thread
 * and the composer draft; the URL is kept in step with `replaceState`, so a
 * refresh or a shared link opens the same face.
 *
 * Which face opens first: an explicit `?mode=` for that visit, else the learner's
 * saved choice, else the lesson page. Switching in the page saves the choice; a
 * `?mode=` link never does. While the saved choice loads nothing is drawn, so
 * neither face flashes before the other.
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
        <div className="grid h-[calc(100dvh-4rem)] place-items-center">
          <p role="status" className="text-sm text-muted-foreground">
            {t("Loading…")}
          </p>
        </div>
      ) : mode === "tutor" ? (
        <TutorTranscript onSwitchMode={switchMode} settings={settings} />
      ) : (
        <LessonLayout onSwitchMode={() => switchMode("tutor")} />
      )}
    </LessonSessionProvider>
  );
}
