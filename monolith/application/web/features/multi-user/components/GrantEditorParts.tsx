"use client";

import { useTranslation } from "react-i18next";
import { AlertCircle, CheckCircle2, Loader2, Save } from "lucide-react";
import type { TFunction } from "i18next";

import type { GrantPayload, LearningPolicy } from "../types";

export type SaveState = "idle" | "saving" | "saved" | "error";

export function emptyGrant(userId: string): GrantPayload {
  return {
    version: 2,
    user_id: userId,
    models: { llm: [] },
    knowledge_bases: [],
    skills: [],
    partners: [],
    enabled_tools: null,
    mcp_tools: null,
    exec_enabled: null,
    learning_policy: null,
  };
}

export const LEARNING_AGE_BANDS = ["6-8", "9-12", "13-15"] as const;

export function conservativeLearningPolicy(): LearningPolicy {
  return {
    age_band: "9-12",
    locked_persona: "teacher",
    allowed_capabilities: ["chat", "immersive_reading"],
    default_capability: "immersive_reading",
    allowed_surfaces: ["chat", "reading"],
    reading: {
      allow_upload: false,
      material_ids: [],
      extensions: [],
    },
  };
}

export function hasModel(grant: GrantPayload, profileId: string, modelId?: string) {
  return grant.models.llm.some((item) => {
    if (item.profile_id !== profileId) return false;
    if (!modelId) return true;
    return Array.isArray(item.model_ids) && item.model_ids.includes(modelId);
  });
}

export function grantFingerprint(grant: GrantPayload): string {
  return JSON.stringify(grant);
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="mb-2 text-xs font-strong uppercase tracking-wide text-muted-foreground">
      {children}
    </h3>
  );
}

export function CheckRow({
  label,
  description,
  checked,
  disabled,
  onToggle,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2 rounded-control border border-border/60 p-2 text-foreground">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={onToggle}
        className="mt-0.5"
      />
      <span className="min-w-0">
        <span className="block truncate">{label}</span>
        {description ? (
          <span className="block truncate text-size-micro text-muted-foreground">
            {description}
          </span>
        ) : null}
      </span>
    </label>
  );
}

/**
 * Default-vs-custom switch for a whitelist field. ``null`` selects the
 * "default" mode; what that resolves to server-side depends on the field —
 * built-in tools default to *all*, MCP tools default to *none* (deny until
 * explicitly granted) — so the default-mode label is caller-supplied.
 */
export function ModeSwitch({
  isCustom,
  disabled,
  onDefault,
  onCustom,
  defaultLabel,
}: {
  isCustom: boolean;
  disabled: boolean;
  onDefault: () => void;
  onCustom: () => void;
  defaultLabel?: string;
}) {
  const { t } = useTranslation();
  const base =
    "rounded-control px-2 py-0.5 text-size-micro font-label transition-colors disabled:cursor-not-allowed disabled:opacity-45";
  return (
    <div className="mb-2 inline-flex gap-1 rounded-control bg-muted/50 p-0.5">
      <button
        type="button"
        disabled={disabled}
        onClick={onDefault}
        className={`${base} ${
          !isCustom
            ? "bg-card text-foreground shadow-card"
            : "text-muted-foreground hover:text-foreground"
        }`}
      >
        {defaultLabel ?? t("Default · all")}
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={onCustom}
        className={`${base} ${
          isCustom
            ? "bg-card text-foreground shadow-card"
            : "text-muted-foreground hover:text-foreground"
        }`}
      >
        {t("Custom")}
      </button>
    </div>
  );
}

export function GrantSaveBar({
  t,
  status,
  statusTone,
  saveState,
  dirty,
  saving,
  disabled,
  onSave,
}: {
  t: TFunction;
  status: string;
  statusTone: string;
  saveState: SaveState;
  dirty: boolean;
  saving: boolean;
  disabled: boolean;
  onSave: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border bg-card px-5 py-3">
      <div
        aria-live="polite"
        className={`flex min-w-0 items-center gap-1.5 text-xs ${statusTone}`}
      >
        {saveState === "error" ? (
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
        ) : saveState === "saved" && !dirty ? (
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        ) : null}
        <span className="truncate">{status}</span>
      </div>
      <button
        onClick={onSave}
        disabled={disabled || !dirty}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-control bg-ink px-3 py-1.5 text-xs font-label text-ink-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
      >
        {saving ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : saveState === "saved" && !dirty ? (
          <CheckCircle2 className="h-3 w-3" />
        ) : (
          <Save className="h-3 w-3" />
        )}
        {saving
          ? t("Saving...")
          : saveState === "saved" && !dirty
            ? t("Saved")
            : t("Save assignments")}
      </button>
    </div>
  );
}

export function grantStatus({
  loading,
  saveState,
  message,
  dirty,
  t,
}: {
  loading: boolean;
  saveState: SaveState;
  message: string;
  dirty: boolean;
  t: TFunction;
}): { status: string; statusTone: string } {
  const status = loading
    ? t("Loading assignments...")
    : saveState === "saving"
      ? t("Saving changes...")
      : saveState === "error"
        ? message || t("Failed to save")
        : saveState === "saved" && !dirty
          ? message || t("Saved just now")
          : dirty
            ? t("Unsaved changes")
            : t("Ready");
  const statusTone =
    saveState === "error"
      ? "text-destructive"
      : saveState === "saved" && !dirty
        ? "text-success"
        : "text-muted-foreground";
  return { status, statusTone };
}
