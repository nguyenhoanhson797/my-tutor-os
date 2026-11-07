"use client";

import { useState } from "react";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/shared/ui/antd";
import { useSettings } from "@/features/settings/store/SettingsStore";

// Surface the result of the initial /api/settings load. The deployment may not
// expose a settings service yet; say so plainly instead of leaking the
// transport error, and keep a retry so a fixed backend is picked up.
export function SettingsLoadStatusBanner() {
  const { t } = useTranslation();
  const { settingsLoading, settingsError, reloadSettings } = useSettings();
  const [retrying, setRetrying] = useState(false);

  if (settingsLoading) {
    return (
      <div className="mt-3 flex items-center gap-2 rounded-control border border-border bg-[var(--color-surface-subtle)] px-3 py-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {t("Loading settings…")}
      </div>
    );
  }

  if (!settingsError) return null;

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await reloadSettings();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div
      role="alert"
      className="mt-3 flex items-start gap-3 rounded-control border border-warning/40 bg-warning-surface px-3 py-2.5 text-sm text-warning-foreground"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t("Settings are not available on this deployment yet.")}</p>
        <p className="mt-1 text-xs leading-5 opacity-90">
          {t("The settings service did not respond. Preferences changed here may not be saved.")}
        </p>
      </div>
      <Button size="small" onClick={() => void handleRetry()} disabled={retrying}>
        <RefreshCw
          className={retrying ? "mr-1 h-3 w-3 animate-spin" : "mr-1 h-3 w-3"}
          aria-hidden="true"
        />
        {t("Retry")}
      </Button>
    </div>
  );
}
