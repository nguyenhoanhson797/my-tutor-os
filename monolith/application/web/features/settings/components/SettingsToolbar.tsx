"use client";

import Tooltip from "@/shared/ui/Tooltip";
import { PageContainer } from "@/shared/ui";
import { Loader2, Save, Undo2, Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSettings } from "@/features/settings/store/SettingsStore";

/** A single, explicit save surface, visible only when there is work to do. */
export function SettingsToolbar() {
  const { t } = useTranslation();
  const {
    draftState,
    saving,
    applying,
    saveDraft,
    applyCatalog,
    discardDraft,
    legacyAvailable,
    toast,
  } = useSettings();
  const busy = saving || applying;
  if (draftState === "clean")
    return toast ? (
      <div
        role="status"
        className="shrink-0 border-t border-[color-mix(in_srgb,var(--border)_50%,transparent)] px-5 py-3 text-center text-xs text-muted-foreground"
      >
        {toast}
      </div>
    ) : null;
  return (
    <div
      data-tour="tour-actions"
      className="shrink-0 border-t border-border bg-canvas"
    >
      <PageContainer width="feature" spacing="toolbar" className="flex flex-wrap items-center justify-between gap-3 px-6 md:px-9">
        <div className="min-w-0" role="status">
          <p className="text-size-compact font-label">
            {draftState === "saved"
              ? t("Draft not applied yet")
              : t("Unsaved changes")}
          </p>
          <p className="mt-0.5 text-size-micro text-muted-foreground">
            {toast || t("Applies pending changes across all settings pages.")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={discardDraft}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-control px-3 py-2 text-xs text-muted-foreground hover:bg-accent disabled:opacity-40"
          >
            <Undo2 size={14} />
            {t("Discard")}
          </button>
          {/* No draft store without the legacy settings service. */}
          {legacyAvailable !== false && (
          <Tooltip label={t("Store these changes without putting them into effect.")} side="top">
            <button
              type="button"
              onClick={() => void saveDraft()}
              disabled={busy || draftState !== "unsaved"}
              className="inline-flex items-center gap-1.5 rounded-control border border-border px-3 py-2 text-xs disabled:opacity-40"
            >
              {saving ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Save size={14} />
              )}
              {t("Save draft")}
            </button>
          </Tooltip>
          )}
          <button
            type="button"
            onClick={applyCatalog}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-control bg-ink px-3 py-2 text-xs font-label text-ink-foreground disabled:opacity-40"
          >
            {applying ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Check size={14} />
            )}
            {t("Apply changes")}
          </button>
        </div>
      </PageContainer>
    </div>
  );
}
