"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/shared/ui/antd";
import { InlineAlert } from "@/shared/ui";
import { useSettings } from "@/features/settings/store/SettingsStore";

// Settings pages that load their own endpoints and never read the legacy
// /api/settings payload. A failed legacy load says nothing about them. The
// retired `agent` name is kept for the frame before its redirect lands.
const INDEPENDENT_SECTIONS = new Set(["ai-models", "agent", "memory", "about"]);

export function dependsOnLegacySettings(pathname: string | null): boolean {
  const section = (pathname ?? "").split("/")[2] || "general";
  return !INDEPENDENT_SECTIONS.has(section);
}

// Surface the result of the initial /api/settings load. A deployment without
// the legacy service answers 404, which the loader treats as "nothing to load";
// a network error or 5xx still shows here with a retry so a fixed backend is
// picked up.
export function SettingsLoadStatusBanner() {
  const { t } = useTranslation();
  const pathname = usePathname();
  const { settingsLoading, settingsError, reloadSettings } = useSettings();
  const [retrying, setRetrying] = useState(false);

  if (!dependsOnLegacySettings(pathname)) return null;

  if (settingsLoading) {
    return (
      <div className="mt-3 flex items-center gap-2 rounded-control border border-border bg-surface-subtle px-3 py-2 text-sm text-muted-foreground">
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
    <InlineAlert
      tone="warning"
      role="alert"
      className="mt-3"
      title={t("Settings are not available on this deployment yet.")}
      action={
        <Button size="small" onClick={() => void handleRetry()} disabled={retrying}>
          <RefreshCw
            className={retrying ? "mr-1 h-3 w-3 animate-spin" : "mr-1 h-3 w-3"}
            aria-hidden="true"
          />
          {t("Retry")}
        </Button>
      }
    >
      <p className="text-xs leading-5 opacity-90">
        {t("The settings service did not respond. Preferences changed here may not be saved.")}
      </p>
    </InlineAlert>
  );
}
