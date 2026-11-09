"use client";

import { useTranslation } from "react-i18next";

import { useVoiceAutoplayPreference } from "@/hooks/useVoiceAutoplay";
import { useVoiceMathSpeakPreference } from "@/hooks/useVoiceMathSpeak";

function PlaybackToggle({
  label,
  description,
  value,
  loading,
  onChange,
}: {
  label: string;
  description: string;
  value: boolean;
  loading: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-6 rounded-card border border-border/60 bg-card/40 px-5 py-4">
      <div className="min-w-0 flex-1">
        <div className="text-size-compact font-label text-foreground">
          {label}
        </div>
        <p className="mt-1 text-size-xs leading-relaxed text-muted-foreground">
          {description}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        disabled={loading}
        onClick={() => onChange(!value)}
        className={`relative mt-0.5 inline-flex h-switch-sm-track-height w-switch-sm-track shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
          value ? "bg-foreground" : "bg-border"
        }`}
        aria-label={label}
      >
        <span
          className={`inline-block size-switch-sm-knob transform rounded-full bg-canvas shadow-card transition-transform ${
            value ? "translate-x-switch-sm-on" : "translate-x-switch-sm-off"
          }`}
        />
      </button>
    </div>
  );
}

export function VoicePlaybackPrefs() {
  const { t } = useTranslation();
  const autoplay = useVoiceAutoplayPreference();
  const mathSpeak = useVoiceMathSpeakPreference();
  return (
    <section className="mb-8">
      <div className="mb-3">
        <h2 className="text-size-base font-strong tracking-tight text-foreground">
          {t("Playback")}
        </h2>
        <p className="mt-1 text-size-xs leading-relaxed text-muted-foreground">
          {t("How spoken replies behave in chat.")}
        </p>
      </div>
      <div className="space-y-3">
        <PlaybackToggle
          label={t("Auto-play replies")}
          description={t(
            "Read each assistant reply aloud automatically. You can also toggle this per conversation from the speaker button.",
          )}
          value={autoplay.value}
          loading={autoplay.loading}
          onChange={autoplay.setValue}
        />
        <PlaybackToggle
          label={t("Math speak")}
          description={t(
            "Read LaTeX as words — fractions, powers, and Greek letters. Turn this off to keep formulas closer to the written math. Dollar signs are never spoken.",
          )}
          value={mathSpeak.value}
          loading={mathSpeak.loading}
          onChange={mathSpeak.setValue}
        />
      </div>
    </section>
  );
}
