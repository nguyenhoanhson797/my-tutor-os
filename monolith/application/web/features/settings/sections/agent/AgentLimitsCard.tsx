"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Field, InlineAlert } from "@/shared/ui";
import { inputClass } from "@/features/settings/components/shared";
import {
  agentErrorMessage,
  type AgentLimits,
  type AgentSettingsApi,
} from "@/lib/agent-settings";

type Draft = { daily_usd: string; daily_tokens: string; monthly_usd: string };

function toDraft(limits: AgentLimits): Draft {
  return {
    daily_usd: limits.daily_usd == null ? "" : String(limits.daily_usd),
    daily_tokens: limits.daily_tokens == null ? "" : String(limits.daily_tokens),
    monthly_usd: limits.monthly_usd == null ? "" : String(limits.monthly_usd),
  };
}

function parseField(value: string, integer: boolean): number | null | "invalid" {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = integer
    ? trimmed.replace(/[\s,_]/g, "")
    : trimmed.replace(/\s|_/g, "").replace(",", ".");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return "invalid";
  if (integer && !Number.isInteger(parsed)) return "invalid";
  return parsed;
}

/**
 * Spend caps for this tenant. Admin-only: the page hides the card entirely for
 * everybody else, and the API rejects the write regardless.
 */
export function AgentLimitsCard({
  api,
  limits,
  onSaved,
}: {
  api: AgentSettingsApi;
  limits: AgentLimits;
  onSaved: (limits: AgentLimits) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft>(() => toDraft(limits));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const parsed = {
    daily_usd: parseField(draft.daily_usd, false),
    daily_tokens: parseField(draft.daily_tokens, true),
    monthly_usd: parseField(draft.monthly_usd, false),
  };
  const invalid = Object.values(parsed).some((value) => value === "invalid");
  const dirty = Object.entries(parsed).some(([field, value]) => {
    const current = limits[field as keyof AgentLimits];
    const next = value === "invalid" ? undefined : value;
    return current !== next;
  });

  async function save() {
    if (invalid) {
      setTouched(true);
      return;
    }
    setSaving(true);
    setError(null);
    setNote(null);
    try {
      const saved = await api.saveLimits({
        daily_usd: parsed.daily_usd === "invalid" ? null : parsed.daily_usd,
        daily_tokens: parsed.daily_tokens === "invalid" ? null : parsed.daily_tokens,
        monthly_usd: parsed.monthly_usd === "invalid" ? null : parsed.monthly_usd,
      });
      onSaved(saved);
      setDraft(toDraft(saved));
      setTouched(false);
      setNote(t("Caps saved. Usage already counted is not reset."));
    } catch (failure) {
      setError(agentErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  const fieldError = (value: number | null | "invalid") =>
    touched && value === "invalid"
      ? t("Enter a number greater than zero, or leave it empty to inherit.")
      : undefined;

  return (
    <div className="grid gap-4">
      <p className="text-size-compact leading-relaxed text-muted-foreground">
        {t(
          "Caps apply to this tenant. Leave a field empty to inherit the platform value; a cap of zero is not allowed.",
        )}
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label={t("Daily spend (USD)")}
          error={fieldError(parsed.daily_usd)}
          hint={t("Resets at midnight, local time.")}
        >
          <input
            id="agent-limit-daily-usd"
            className={inputClass}
            inputMode="decimal"
            value={draft.daily_usd}
            onChange={(event) =>
              setDraft((current) => ({ ...current, daily_usd: event.target.value }))
            }
            placeholder={t("Inherit")}
            disabled={saving}
          />
        </Field>
        <Field
          label={t("Daily tokens")}
          error={fieldError(parsed.daily_tokens)}
          hint={t("A hard stop even when no USD price is known.")}
        >
          <input
            id="agent-limit-daily-tokens"
            className={inputClass}
            inputMode="numeric"
            value={draft.daily_tokens}
            onChange={(event) =>
              setDraft((current) => ({ ...current, daily_tokens: event.target.value }))
            }
            placeholder={t("Inherit")}
            disabled={saving}
          />
        </Field>
        <Field
          label={t("Monthly spend (USD)")}
          error={fieldError(parsed.monthly_usd)}
          hint={t("Calendar month, local time.")}
        >
          <input
            id="agent-limit-monthly-usd"
            className={inputClass}
            inputMode="decimal"
            value={draft.monthly_usd}
            onChange={(event) =>
              setDraft((current) => ({ ...current, monthly_usd: event.target.value }))
            }
            placeholder={t("Inherit")}
            disabled={saving}
          />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          onClick={() => void save()}
          disabled={saving || !dirty}
          loading={saving}
        >
          {t("Save caps")}
        </Button>
        {dirty && !saving ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraft(toDraft(limits));
              setTouched(false);
              setError(null);
            }}
          >
            {t("Discard")}
          </Button>
        ) : null}
      </div>
      {note ? (
        <InlineAlert tone="success" appearance="plain">
          {note}
        </InlineAlert>
      ) : null}
      {error ? (
        <InlineAlert tone="danger" appearance="plain">
          {error}
        </InlineAlert>
      ) : null}
    </div>
  );
}
