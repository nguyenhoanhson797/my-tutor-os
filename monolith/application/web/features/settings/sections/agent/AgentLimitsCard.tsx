"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Field, InlineAlert } from "@/shared/ui";
import { inputClass, subPanelClass } from "@/features/settings/components/shared";
import {
  agentErrorMessage,
  formatCount,
  formatUsd,
  type AgentLimitLayer,
  type AgentSettings,
  type AgentSettingsApi,
} from "@/lib/agent-settings";

type Draft = {
  tenant_daily_usd: string;
  tenant_monthly_usd: string;
};

function value(value: number | null | undefined): string {
  return value == null ? "" : String(value);
}

function toDraft(settings: AgentSettings): Draft {
  return {
    tenant_daily_usd: value(settings.limits.tenant?.daily_usd),
    tenant_monthly_usd: value(settings.limits.tenant?.monthly_usd),
  };
}

function parseField(raw: string): number | null | "invalid" {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/\s|_/g, "").replace(",", ".");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return "invalid";
  return parsed;
}

/** "set by this workspace" / "inherited from the platform" for a limit layer. */
function layerSource(layer: AgentLimitLayer | null | undefined): string | null {
  if (!layer?.source) return null;
  if (layer.source === "tenant") return "Set by this workspace";
  if (layer.source === "user") return "Set for you";
  if (layer.source === "default") return "Platform default";
  if (layer.source === "env") return "Platform setting";
  if (layer.source === "unset") return "Not set in this workspace";
  return null;
}

/**
 * Spend caps.
 *
 * Only the tenant layer is writable, and this screen writes its two USD
 * fields: `PUT /agent/settings` accepts `limits: {tenant}` (which also knows
 * `daily_tokens`) and refuses anything else (bodies are `extra="forbid"`).
 * The member layer and the operator ceiling are shown as the effective values.
 * Caps are stored here but not applied to turns: enforcement today comes from
 * the deployment configuration (#16 reads the environment ceilings, not these
 * rows). A follow-up has to connect the saved rows before they bind.
 */
export function AgentLimitsCard({
  api,
  settings,
  canEdit,
  onSaved,
}: {
  api: AgentSettingsApi;
  settings: AgentSettings;
  canEdit: boolean;
  onSaved: (settings: AgentSettings) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft>(() => toDraft(settings));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const parsed = {
    tenant_daily_usd: parseField(draft.tenant_daily_usd),
    tenant_monthly_usd: parseField(draft.tenant_monthly_usd),
  };
  const invalid = Object.values(parsed).some((entry) => entry === "invalid");
  const current = {
    tenant_daily_usd: settings.limits.tenant?.daily_usd ?? null,
    tenant_monthly_usd: settings.limits.tenant?.monthly_usd ?? null,
  };
  const dirty = (Object.keys(parsed) as (keyof Draft)[]).some((field) => {
    const next = parsed[field];
    return (next === "invalid" ? undefined : next) !== current[field];
  });

  async function save() {
    if (invalid || !canEdit) return;
    if (!settings.provider || !settings.model) {
      setError(t("Choose a provider and model before saving caps."));
      return;
    }
    setSaving(true);
    setError(null);
    setNote(null);
    try {
      // This card owns `limits` and nothing else. `base_url` is left out so the
      // stored endpoint is kept: it belongs to the provider form, and a value
      // that came from the environment would be revalidated as if typed.
      //
      // `provider`/`model` are still carried so a workspace with a resolved
      // pair keeps working against the strict body (`model` required). They
      // are dropped as soon as `PUT /agent/settings` accepts a partial body,
      // which is the same change that removes the required `model`.
      const next = await api.saveSettings({
        ...(settings.provider ? { provider: settings.provider } : {}),
        ...(settings.model ? { model: settings.model } : {}),
        limits: {
          tenant: {
            daily_usd: parsed.tenant_daily_usd === "invalid" ? null : parsed.tenant_daily_usd,
            monthly_usd: parsed.tenant_monthly_usd === "invalid" ? null : parsed.tenant_monthly_usd,
          },
        },
      });
      onSaved(next);
      setDraft(toDraft(next));
      setNote(t("Caps saved. Usage already counted is not reset."));
    } catch (failure) {
      setError(agentErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  const fieldError = (entry: number | null | "invalid") =>
    entry === "invalid"
      ? t("Enter a number greater than zero, or leave it empty to inherit.")
      : undefined;

  const global = settings.limits.global;
  const tenantSource = layerSource(settings.limits.tenant);
  const memberSource = layerSource(settings.limits.user);

  return (
    <form
      className="grid gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <p className="text-size-compact leading-relaxed text-muted-foreground">
        {canEdit
          ? t(
              "Leave a field empty to inherit the layer above; a cap of zero is not allowed. These values are saved but not applied to turns yet; today's caps come from the deployment configuration.",
            )
          : t("Only a workspace administrator can change these caps.")}
      </p>

      <fieldset className="grid gap-4" disabled={!canEdit || saving}>
        <legend className="text-size-sm font-label text-foreground">
          {t("Workspace limits")}
        </legend>
        {tenantSource ? (
          <p className="text-size-micro text-muted-foreground">{t(tenantSource)}</p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t("Daily spend (USD)")}
            error={fieldError(parsed.tenant_daily_usd)}
            hint={t("Resets at midnight, UTC.")}
          >
            <input
              id="agent-tenant-daily-usd"
              className={inputClass}
              inputMode="decimal"
              value={draft.tenant_daily_usd}
              onChange={(event) =>
                setDraft((current) => ({ ...current, tenant_daily_usd: event.target.value }))
              }
              placeholder={t("Inherit")}
              readOnly={!canEdit}
            />
          </Field>
          <Field
            label={t("Monthly spend (USD)")}
            error={fieldError(parsed.tenant_monthly_usd)}
            hint={t("Calendar month, UTC.")}
          >
            <input
              id="agent-tenant-monthly-usd"
              className={inputClass}
              inputMode="decimal"
              value={draft.tenant_monthly_usd}
              onChange={(event) =>
                setDraft((current) => ({ ...current, tenant_monthly_usd: event.target.value }))
              }
              placeholder={t("Inherit")}
              readOnly={!canEdit}
            />
          </Field>
        </div>
      </fieldset>

      <section className="grid gap-2">
        <h3 className="text-size-sm font-label text-foreground">{t("Member limits")}</h3>
        {memberSource ? (
          <p className="text-size-micro text-muted-foreground">{t(memberSource)}</p>
        ) : null}
        <dl className="grid gap-2 text-size-compact sm:grid-cols-2">
          <div>
            <dt className="text-size-micro text-muted-foreground">
              {t("Daily spend per member")}
            </dt>
            <dd className="font-label text-foreground">
              {settings.limits.user?.daily_usd != null
                ? t("{{usd}} per day", { usd: formatUsd(settings.limits.user.daily_usd) })
                : t("Inherited")}
            </dd>
          </div>
          <div>
            <dt className="text-size-micro text-muted-foreground">
              {t("Daily tokens per member")}
            </dt>
            <dd className="font-label text-foreground">
              {settings.limits.user?.daily_tokens != null
                ? t("{{tokens}} tokens per day", {
                    tokens: formatCount(settings.limits.user.daily_tokens),
                  })
                : t("Inherited")}
            </dd>
          </div>
        </dl>
        <p className="text-size-micro text-muted-foreground">
          {t("Per-member caps come from the deployment configuration and cannot be changed here.")}
        </p>
      </section>

      <div className={`px-4 py-3 ${subPanelClass}`}>
        <p className="text-size-micro font-label uppercase tracking-[0.14em] text-muted-foreground">
          {t("Operator ceiling (read-only)")}
        </p>
        <p className="mt-1 text-size-compact text-foreground">
          {global?.daily_usd != null
            ? t("{{usd}} per day", { usd: formatUsd(global.daily_usd) })
            : t("No daily ceiling")}
          {global?.monthly_usd != null
            ? ` · ${t("{{usd}} per month", { usd: formatUsd(global.monthly_usd) })}`
            : ""}
          {global?.daily_tokens != null
            ? ` · ${t("{{tokens}} tokens per day", { tokens: formatCount(global.daily_tokens) })}`
            : ""}
        </p>
        <p className="mt-1 text-size-micro text-muted-foreground">
          {t("Set by the operator. It cannot be changed from this workspace.")}
        </p>
      </div>

      {canEdit ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              size="sm"
              disabled={saving || !dirty || invalid || !settings.provider || !settings.model}
              loading={saving}
            >
              {t("Save caps")}
            </Button>
            {dirty && !saving ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDraft(toDraft(settings));
                  setError(null);
                }}
              >
                {t("Discard")}
              </Button>
            ) : null}
          </div>
          {!settings.provider || !settings.model ? (
            <p className="text-size-micro text-muted-foreground">
              {t("Choose a provider and model before saving caps.")}
            </p>
          ) : null}
        </div>
      ) : null}
      {note ? (
        <InlineAlert tone="success" appearance="plain" role="status">
          {note}
        </InlineAlert>
      ) : null}
      {error ? (
        <InlineAlert tone="danger" appearance="plain">
          {error}
        </InlineAlert>
      ) : null}
    </form>
  );
}
