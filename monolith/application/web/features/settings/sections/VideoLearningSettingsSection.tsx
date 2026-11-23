"use client";

import { useSettings } from "@/features/settings/store/SettingsStore";
import { useStagedSettings } from "@/features/settings/store/useStagedSettings";
import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, Server, Youtube } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SettingsPageHeader } from "@/features/settings/components/shared";
import { fieldClass } from "@/shared/ui";
import { Select } from "@/shared/ui/antd";
import {
  getVideoLearningSettings,
  testInvidious,
  type VideoLearningSettings,
} from "@/lib/video-learning-api";

const DEFAULTS: VideoLearningSettings = {
  version: 1,
  default_provider: "youtube",
  youtube: { transcript_provider: "youtube_transcript_api" },
  invidious: { api_base_url: "", public_base_url: "" },
};

export default function VideoLearningSettingsPage() {
  const { t } = useTranslation();
  const { draftRevision } = useSettings();
  const [live, setLive] = useState(DEFAULTS);
  const [settings, setSettings] = useStagedSettings("video-learning", live, setLive);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  useEffect(() => {
    void getVideoLearningSettings()
      .then(setLive)
      .catch((error) =>
        setMessage(
          error instanceof Error
            ? error.message
            : t("Settings could not be loaded."),
        ),
      )
      .finally(() => setLoading(false));
  }, [t, draftRevision]);

  const test = async () => {
    setMessage(t("Testing Invidious…"));
    try {
      const result = await testInvidious(settings);
      setMessage(
        result.ok
          ? t("Invidious connected ({{message}}).", result)
          : t("Invidious unavailable: {{message}}", result),
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : t("Connection test failed."),
      );
    }
  };

  return (
    <div className="space-y-6">
      <SettingsPageHeader
        title={t("Video learning")}
        description={t(
          "Choose native YouTube or a self-hosted Invidious instance. Provider changes do not rebuild learning materials or reset progress.",
        )}
      />
      {loading ? (
        <Loader2 className="h-5 w-5 animate-spin" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                [
                  "youtube",
                  Youtube,
                  t(
                    "Official privacy-enhanced IFrame Player. No media is proxied or stored.",
                  ),
                ],
                [
                  "invidious",
                  Server,
                  t(
                    "HTML5 playback through your configured Invidious instance.",
                  ),
                ],
              ] as const
            ).map(([provider, Icon, description]) => (
              <button
                key={provider}
                type="button"
                onClick={() =>
                  setSettings((current) => ({
                    ...current,
                    default_provider: provider,
                  }))
                }
                className={`rounded-card border p-card text-left ${settings.default_provider === provider ? "border-primary ring-1 ring-brand-text" : "border-border"}`}
              >
                <div className="flex items-center gap-2 font-label">
                  <Icon className="h-5 w-5" />
                  {provider === "youtube"
                    ? t("Native YouTube")
                    : t("Self-hosted Invidious")}
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  {description}
                </p>
              </button>
            ))}
          </div>

          {/* Invidious fields only apply when Invidious is the chosen provider. */}
          {settings.default_provider === "invidious" && (
          <div className="space-y-4 rounded-card border border-border p-panel">
            <h3 className="font-label">{t("Invidious connection")}</h3>
            <label className="block text-sm">
              <span className="mb-1 block">{t("Backend API origin")}</span>
              <input
                value={settings.invidious.api_base_url}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    invidious: {
                      ...current.invidious,
                      api_base_url: event.target.value,
                    },
                  }))
                }
                placeholder={t("Invidious API URL")}
                className={fieldClass("md", "w-full font-mono")}
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block">
                {t("Browser-facing origin (optional)")}
              </span>
              <input
                value={settings.invidious.public_base_url}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    invidious: {
                      ...current.invidious,
                      public_base_url: event.target.value,
                    },
                  }))
                }
                placeholder={t("Defaults to the API origin")}
                className={fieldClass("md", "w-full font-mono")}
              />
            </label>
            <button
              type="button"
              onClick={() => void test()}
              className="rounded-control border border-border px-3 py-2 text-sm"
            >
              {t("Test connection")}
            </button>
          </div>
          )}

          <div className="flex items-center justify-between gap-4 rounded-card border border-border p-card text-sm">
            <span>
              <strong>{t("YouTube transcript adapter")}</strong>
              <br />
              <span className="text-muted-foreground">
                {t(
                  "Optional captions; playback remains available when the package or captions are unavailable.",
                )}
              </span>
            </span>
            <Select
              aria-label={t("YouTube transcript adapter")}
              value={settings.youtube.transcript_provider}
              onChange={(next) =>
                setSettings((current) => ({
                  ...current,
                  youtube: {
                    transcript_provider: String(next) as
                      | "youtube_transcript_api"
                      | "none",
                  },
                }))
              }
              className="min-w-select"
              options={[
                {
                  value: "youtube_transcript_api",
                  label: t("youtube-transcript-api"),
                },
                { value: "none", label: t("Disabled") },
              ]}
            />
          </div>

          <div className="flex items-center gap-3">
            {message && (
              <p className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                <CheckCircle2 className="h-4 w-4" />
                {message}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
