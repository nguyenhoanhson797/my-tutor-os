"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Bot, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Callout, Field, InlineAlert, Skeleton } from "@/shared/ui";
import {
  SettingsPageHeader,
  SettingSection,
  inputClass,
  selectClass,
} from "@/features/settings/components/shared";
import { useSettingsAccess } from "@/features/settings/navigation/SettingsAccessProvider";
import {
  AGENT_PROVIDERS,
  OPENAI_COMPATIBLE_PROVIDER,
  agentBaseUrlReason,
  agentErrorMessage,
  clientTimeZone,
  createAgentSettingsApi,
  formatCompactTokens,
  providerModels,
  type AgentSettings,
  type AgentSettingsApi,
  type AgentUsage,
} from "@/lib/agent-settings";
import { AgentKeyCard } from "./agent/AgentKeyCard";
import { AgentUsageCard } from "./agent/AgentUsageCard";
import { baseUrlMessage } from "./agent/baseUrlMessage";

/**
 * The workspace is the heaviest part of this page and only mounts once the
 * settings payload has arrived, so its code loads on demand instead of riding
 * in the section's first chunk. `ssr: false` because it can never render on the
 * server: this section shows its skeleton until the client fetch resolves, so
 * there is no server markup for the chunk to hydrate, and keeping it out of the
 * server render keeps its script out of the initial HTML.
 */
function EnginesWorkspaceLoading() {
  const { t } = useTranslation();
  // The same geometry and status line as the workspace's own loading rail, so
  // the swap does not move the page.
  return (
    <div className="grid items-start gap-5 xl:grid-cols-settings-split xl:gap-6" aria-busy="true">
      <div role="status" aria-label={t("Loading your installed AI tools.")} className="grid gap-2">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

const EnginesWorkspace = dynamic(() => import("./agent/EnginesWorkspace"), {
  ssr: false,
  loading: EnginesWorkspaceLoading,
});

interface AgentSettingsSectionProps {
  api?: AgentSettingsApi;
}

/**
 * The endpoint the provider form owns: the override on the row `PUT` writes
 * (the caller's own row when they have one), never the resolved value, which
 * may come from another layer. Older servers send only `base_url`, and their
 * resolution started at the workspace row, so falling back keeps a save from
 * clearing a stored override.
 */
function baseUrlOverride(settings: AgentSettings): string {
  return "base_url_override" in settings
    ? (settings.base_url_override ?? "")
    : (settings.base_url ?? "");
}

export default function AgentSettingsSection({ api: injected }: AgentSettingsSectionProps) {
  const { t } = useTranslation();
  const access = useSettingsAccess();
  const api = useMemo(() => injected ?? createAgentSettingsApi(), [injected]);
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [usage, setUsage] = useState<AgentUsage | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [baseUrlTouched, setBaseUrlTouched] = useState(false);
  const [baseUrlError, setBaseUrlError] = useState<string | null>(null);
  const [savingSelection, setSavingSelection] = useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [selectionNote, setSelectionNote] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setLoadError(null);
      setUsageError(null);
      try {
        const next = await api.load(signal);
        if (signal?.aborted) return;
        setSettings(next);
        setProvider(next.provider ?? "");
        setModel(next.model ?? "");
        setBaseUrl(baseUrlOverride(next));
      } catch (failure) {
        if (signal?.aborted) return;
        setLoadError(agentErrorMessage(failure));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
      try {
        const next = await api.loadUsage(clientTimeZone(), signal);
        if (signal?.aborted) return;
        setUsage(next);
      } catch (failure) {
        if (signal?.aborted) return;
        setUsageError(agentErrorMessage(failure));
      }
    },
    [api],
  );

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the fetch is the external system this page mirrors
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  /**
   * Re-read the settings without the page skeleton, for use after a key delete:
   * the next layer (workspace, then platform) may already be answering.
   */
  const refreshSettings = useCallback(async () => {
    try {
      const next = await api.load();
      setSettings(next);
      setProvider(next.provider ?? "");
      setModel(next.model ?? "");
      setBaseUrl(baseUrlOverride(next));
      setBaseUrlTouched(false);
      setBaseUrlError(null);
    } catch {
      // Keep what is on screen; the delete already succeeded and said so.
    }
  }, [api]);

  /** A save made inside the engines workspace returned the whole settings payload. */
  const applyLoadedSettings = useCallback((next: AgentSettings) => {
    setSettings(next);
    setProvider(next.provider ?? "");
    setModel(next.model ?? "");
    setBaseUrl(baseUrlOverride(next));
    setBaseUrlTouched(false);
    setBaseUrlError(null);
  }, []);

  // `permissions` is computed per caller by the server. The settings access
  // gate only decides whether the page is reachable; an older server without
  // `permissions` falls back to it, and the server still enforces every write.
  const canEdit =
    settings?.permissions?.can_edit_settings ?? (access.resolved && !access.hideAdminOnly);

  const baseUrlValue = baseUrl.trim();
  // The form owns the workspace override. The resolved value is only the
  // placeholder: echoing it would copy the user's own key or the environment
  // into the tenant row, and would revalidate a URL nobody typed.
  const savedBaseUrl = settings ? baseUrlOverride(settings) : "";
  const baseUrlDirty = settings != null && baseUrlValue !== savedBaseUrl.trim();
  const selectionDirty =
    settings != null &&
    (provider !== (settings.provider ?? "") ||
      model.trim() !== (settings.model ?? "") ||
      baseUrlDirty);
  const modelMissing = selectionDirty && model.trim().length === 0;
  const baseUrlRequired = provider === OPENAI_COMPATIBLE_PROVIDER;
  const resolvedBaseUrl = settings?.base_url ?? null;  // The form edits whichever row wins (the caller's own row once they have a key), so any
  // resolved endpoint is one this save can fall back on.
  // Prices describe the model the server has stored. Before a model is saved
  // there is nothing to price, so no warning belongs on the screen yet.
  const savedModel = (settings?.model ?? "").trim();
  const priceWarning =
    settings?.prices == null ||
    settings.prices.in_per_mtok == null ||
    settings.prices.out_per_mtok == null
      ? "unknown"
      : settings.prices.source !== "table"
        ? "fallback"
        : null;
  // The model's own size, from its catalog entry: one read-only line, and only
  // when the server carries the numbers. A missing number is never invented.
  const modelLimitsParts: string[] = [];
  if (settings?.model_limits?.context_window != null) {
    modelLimitsParts.push(
      t("Context {{value}}", { value: formatCompactTokens(settings.model_limits.context_window) }),
    );
  }
  if (settings?.model_limits?.max_output != null) {
    modelLimitsParts.push(
      t("Max output {{value}}", { value: formatCompactTokens(settings.model_limits.max_output) }),
    );
  }
  const baseUrlAvailable = baseUrlValue.length > 0 || resolvedBaseUrl != null;
  const baseUrlMissing = baseUrlRequired && !baseUrlAvailable;
  const defaultBaseUrl =
    settings?.providers?.find((entry) => entry.id === provider)?.default_base_url ?? null;
  const baseUrlPlaceholder =
    baseUrlDirty && !baseUrlValue
      ? (defaultBaseUrl ?? t("https://api.example.com/v1"))
      : (resolvedBaseUrl ?? defaultBaseUrl ?? t("https://api.example.com/v1"));
  const baseUrlHint = !canEdit
    ? undefined
    : baseUrlRequired
      ? t(
          "The endpoint the tutor calls, including its /v1 path. It must be a public https:// address.",
        )
      : baseUrlDirty || baseUrlValue.length > 0
        ? t("Saving with this field empty removes the override.")
        : resolvedBaseUrl ?? defaultBaseUrl
          ? t("Optional. Leave empty to use {{url}}.", {
              url: resolvedBaseUrl ?? defaultBaseUrl,
            })
          : t("Optional. Leave empty to use the provider's default endpoint.");

  async function saveSelection() {
    if (baseUrlMissing) setBaseUrlTouched(true);
    if (!provider || !model.trim() || baseUrlMissing) return;
    setSavingSelection(true);
    setSelectionError(null);
    setBaseUrlError(null);
    setSelectionNote(null);
    try {
      // The route requires both `provider` and `model` (min_length 1), so both
      // go in every time. `base_url` goes in only when the user changed the
      // workspace override: a string sets it and `null` clears it.
      const next = await api.saveSettings({
        provider,
        model: model.trim(),
        ...(baseUrlDirty ? { base_url: baseUrlValue || null } : {}),
      });
      setSettings(next);
      setProvider(next.provider ?? "");
      setModel(next.model ?? "");
      setBaseUrl(baseUrlOverride(next));
      setBaseUrlTouched(false);
      setSelectionNote(t("Provider and model saved."));
    } catch (failure) {
      const reason = agentBaseUrlReason(failure);
      if (reason) setBaseUrlError(baseUrlMessage(t, reason));
      else setSelectionError(agentErrorMessage(failure));
    } finally {
      setSavingSelection(false);
    }
  }

  if (loading) {
    return (
      <div aria-busy="true" className="grid gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (loadError || !settings) {
    return (
      <div className="grid gap-4">
        <SettingsPageHeader title={t("AI & Models")} />
        <InlineAlert
          tone="danger"
          title={t("Could not load the agent settings")}
          action={
            <Button size="sm" variant="secondary" onClick={() => void load()}>
              {t("Try again")}
            </Button>
          }
        >
          {loadError ?? t("The server returned no settings.")}
        </InlineAlert>
      </div>
    );
  }

  const providerChoices = settings.providers?.length ? settings.providers : AGENT_PROVIDERS;
  const providerOptions = providerChoices.map((entry) => ({
    value: entry.id,
    label: entry.label,
  }));
  if (provider && !providerOptions.some((option) => option.value === provider)) {
    providerOptions.push({ value: provider, label: provider });
  }
  const suggestions =
    settings.providers?.find((entry) => entry.id === provider)?.models ?? providerModels(provider);

  // The API provider engine's editor: the detail pane of the provider rail row
  // inside the engines workspace, or the page's own column when the workspace
  // is off (the backends flag), so the BYOK form and key stay reachable both ways.
  const providerEditor = (
    <>
      {savedModel && priceWarning ? (
        <InlineAlert tone="warning" appearance="plain" className="mb-6">
          {priceWarning === "unknown"
            ? t("The model price is unknown, so USD caps cannot be checked yet.")
            : t("This model uses fallback pricing, so USD caps are approximate.")}
        </InlineAlert>
      ) : null}

      <SettingSection
        title={t("Provider and model")}
        description={t("The model that answers the tutor's turns and tool calls.")}
      >
        <form
          className="grid gap-4 py-5"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (canEdit) void saveSelection();
          }}
        >
          {!canEdit ? (
            <p className="text-size-compact text-muted-foreground">
              {t("Only a workspace administrator can change this.")}
            </p>
          ) : null}
          {/* One column, not two: every field keeps the same label/field/helper
              rhythm down the page, so nothing sits at a different height. */}
          <div className="grid gap-4">
            <Field
              label={t("Provider")}
              hint={canEdit ? t("Choose where the model is hosted.") : undefined}
            >
              <select
                id="agent-provider"
                className={selectClass}
                value={provider}
                onChange={(event) => {
                  const next = event.target.value;
                  setProvider(next);
                  setModel("");
                  // An endpoint belongs to the provider it was saved for: another
                  // provider starts empty (and saving then clears the override).
                  setBaseUrl(next === (settings.provider ?? "") ? baseUrlOverride(settings) : "");
                  setBaseUrlTouched(false);
                  setBaseUrlError(null);
                  setSelectionNote(null);
                }}
                disabled={!canEdit || savingSelection}
              >
                <option value="">{t("Select a provider")}</option>
                {providerOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label={t("Model")}
              error={modelMissing ? t("Enter a model name before saving.") : undefined}
              hint={
                canEdit
                  ? suggestions.length
                    ? t("Pick a suggestion or type a model name your account can use.")
                    : t("Type the model name exactly as the provider writes it.")
                  : undefined
              }
            >
              <input
                id="agent-model"
                className={inputClass}
                value={model}
                onChange={(event) => {
                  setModel(event.target.value);
                  setSelectionNote(null);
                }}
                list="agent-model-suggestions"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder={t("e.g. gpt-4.1-mini")}
                readOnly={!canEdit}
                disabled={savingSelection}
              />
            </Field>
            {modelLimitsParts.length ? (
              <p className="mt-1 text-size-micro text-muted-foreground">
                {modelLimitsParts.join(" · ")}
              </p>
            ) : null}
            <datalist id="agent-model-suggestions">
              {suggestions.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
            <Field
              label={t("Base URL")}
              error={
                baseUrlError ??
                (baseUrlMissing && canEdit && baseUrlTouched
                  ? t("Enter the endpoint URL, e.g. https://api.example.com/v1")
                  : undefined)
              }
              hint={baseUrlHint}
            >
              <input
                id="agent-base-url"
                className={inputClass}
                type="url"
                inputMode="url"
                value={baseUrl}
                onChange={(event) => {
                  setBaseUrl(event.target.value);
                  setBaseUrlError(null);
                  setSelectionNote(null);
                }}
                onBlur={() => setBaseUrlTouched(true)}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                maxLength={500}
                placeholder={baseUrlPlaceholder}
                readOnly={!canEdit}
                disabled={savingSelection}
              />
            </Field>
          </div>
          {canEdit ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                size="sm"
                disabled={
                  !provider || !model.trim() || baseUrlMissing || !selectionDirty || savingSelection
                }
                loading={savingSelection}
              >
                {t("Save provider and model")}
              </Button>
              {selectionNote ? (
                <InlineAlert tone="success" appearance="plain" role="status">
                  {selectionNote}
                </InlineAlert>
              ) : null}
              {selectionError ? (
                <InlineAlert tone="danger" appearance="plain">
                  {selectionError}
                </InlineAlert>
              ) : null}
            </div>
          ) : null}
        </form>
      </SettingSection>

      <SettingSection
        title={t("Your provider key")}
        description={t(
          "Keys are billed by the provider you choose. The tutor only uses the one saved here.",
        )}
      >
        <div className="py-5">
          <AgentKeyCard
            key={provider}
            api={api}
            provider={provider}
            model={model.trim() || null}
            baseUrl={baseUrlDirty && baseUrlValue ? baseUrlValue : null}
            needsBaseUrl={baseUrlMissing}
            canEdit={canEdit}
            agentEnabled={settings.agent_enabled}
            keyStatus={{
              scope: "user",
              last4: settings.key_last4,
              provider: settings.provider,
              updated_at: settings.key_updated_at,
            }}
            configured={settings.configured}
            keySource={settings.key_source}
            disabled={!provider}
            onRefresh={() => void refreshSettings()}
            onKeyChange={(status) =>
              setSettings((current) =>
                current
                  ? {
                      ...current,
                      configured: status != null,
                      key_last4: status?.last4 ?? null,
                      key_updated_at: status?.updated_at ?? null,
                      key_source: status ? "user" : current.key_source,
                    }
                  : current,
              )
            }
          />
          {settings.key_source === "workspace" ? (
            <p className="mt-3 text-size-compact text-muted-foreground">
              {t("A workspace key is answering turns until you save your own.")}
            </p>
          ) : null}
          {settings.key_source === "platform" && settings.allow_platform_key ? (
            <p className="mt-3 flex items-start gap-2 text-size-compact text-muted-foreground">
              <Bot aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
              {t("The platform key is answering turns until you save your own.")}
            </p>
          ) : null}
        </div>
      </SettingSection>
    </>
  );

  return (
    <div>
      <SettingsPageHeader
        title={t("AI & Models")}
        description={t(
          "Choose the model the tutor uses, connect your own provider key, and watch what it spends.",
        )}
      />

      {!settings.agent_enabled ? (
        <Callout
          tone="info"
          icon={<Lock aria-hidden className="h-4 w-4" />}
          title={t("The agent is switched off right now")}
          className="mb-8"
        >
          {t(
            "You can save a provider, model and key now. The tutor will not call it until an administrator turns the agent on.",
          )}
        </Callout>
      ) : null}

      <div className="mb-8">
        <EnginesWorkspace
          settings={settings}
          canEdit={canEdit}
          providerDetail={providerEditor}
          onSettingsSaved={applyLoadedSettings}
        />
      </div>

      <SettingSection
        title={t("Usage today")}
        description={t("What the tutor has spent for you since midnight, UTC.")}
      >
        <div className="py-5">
          {usageError ? (
            <InlineAlert tone="warning" appearance="plain">
              {usageError}
            </InlineAlert>
          ) : (
            <AgentUsageCard usage={usage} />
          )}
        </div>
      </SettingSection>

      {/* Spend and usage caps live on their own page, where every layer (self,
          workspace, member) and its source is stated. One line, honest hand-off. */}
      <p className="text-size-compact">
        <Link
          href="/settings/usage-limits"
          className="underline underline-offset-4 hover:text-foreground"
        >
          {t("Usage and spend caps, for you and this workspace")}
        </Link>
      </p>
    </div>
  );
}
