"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Check, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { formatConfiguredProviderName } from "@/lib/provider-branding";
import Tooltip from "@/shared/ui/Tooltip";
import ProviderIcon from "@/features/settings/components/ProviderIcon";
import {
  useSettings,
  type CatalogModel,
  type ServiceName,
} from "@/features/settings/store/SettingsStore";
import {
  flattenModels,
  modelProvider,
  providerAdapter,
  providerIdentity,
  providerProbeInput,
  providerRegistry,
  providerServiceSupport,
  SERVICE_TITLES,
  type ProviderSource,
} from "@/lib/provider-registry";
import { stageRegistryAction, type RegistryEdit } from "@/lib/provider-registry";
import { voiceModelOptions } from "@/lib/voice-settings";
import { randomUuid } from "@/lib/random-uuid";

import EmbeddingModelUsage from "./EmbeddingModelUsage";
import { ModelTestPanel } from "./ModelTestPanel";
import {
  EditableRegistryName,
  RegistryField,
  RegistryModelIdField,
  RegistryProbe,
  registryButton,
  registryDanger,
  registryPrimary,
} from "./RegistryControls";
import { ServicePreviewPanel } from "./ServicePreviewPanel";
import { inputClass, subPanelClass } from "./shared";
import { VoiceDiscoveryField } from "./VoiceDiscoveryField";
import { VoiceModelFields } from "./VoiceModelFields";
import { VoicePreviewPanel } from "./VoicePreviewPanel";
import { providerOptions } from "./AddModelPanel";
import type { ModelRow } from "./modelWorkspaceTypes";
import { Select } from "@/shared/ui/antd";


export function ModelEditor({
  row,
  sources,
  declared,
  onRemoved,
}: {
  row: ModelRow;
  sources: ProviderSource[];
  declared: (source: ProviderSource) => boolean;
  onRemoved: () => void;
}) {
  const { t, i18n } = useTranslation();
  const uiLanguage = i18n?.resolvedLanguage ?? i18n?.language ?? "en";
  const [custom, setCustom] = useState(false);
  const {
    draft,
    providers,
    connectionTargets,
    mutateCatalog,
    applying,
  } = useSettings();
  const stageRegistry = async (edit: RegistryEdit) => {
    mutateCatalog((next) => stageRegistryAction(next, edit));
    return true;
  };
  const { service, profile, model } = row;
  const provider = modelProvider(draft, service, profile, model);
  const visible = sources.filter(source => declared(source) || source.id === provider?.id || (service !== "search" && custom && source.source.service_overrides?.[service === "task" ? "llm" : service]?.enabled !== false));
  const speechProvider = (provider?.source.service_overrides?.[service]?.enabled && provider.source.service_overrides[service]?.binding) || model?.provider_ref?.binding || profile.provider_ref?.binding || provider?.provider || profile.binding || "custom";
  const speechOptions = providers[service]?.find(p => p.value === speechProvider)?.voice_options;
  const speechPreset = voiceModelOptions(speechOptions, model?.model ?? "");
  const [listed, setListed] = useState<{
    provider: string;
    models: { id: string; services?: ServiceName[] }[];
  } | null>(null);
  const name = model
    ? model.name || model.model || t("New model")
    : profile.display_name || profile.name;
  const managed = Boolean(
    model?.managed_by || profile.read_only || profile.managed_by,
  );
  const saved = draft.services[service].profiles.find(
    (p) => p.id === profile.id,
  );
  const savedModel =
    service === "search"
      ? Boolean(saved && !saved.provider_only)
      : saved?.models.some((m) => m.id === model?.id);
  const active =
    savedModel &&
    draft.services[service].active_profile_id === profile.id &&
    (!model || draft.services[service].active_model_id === model.id);
  const task = draft.services.task;
  const assignedToTask = Boolean(model && [task, ...Object.values(task.overrides ?? {})].some((choice) =>
    (service === "llm" && choice.mode === "reference" && choice.selection?.profile_id === profile.id && choice.selection?.model_id === model.id) ||
    (service === "task" && choice.mode === "profiles" && choice.active_profile_id === profile.id && choice.active_model_id === model.id)
  ));
  const update = (field: keyof CatalogModel, value: unknown) =>
    mutateCatalog((next) => {
      const target = next.services[service].profiles
        .find((p) => p.id === profile.id)
        ?.models.find((m) => m.id === model?.id);
      if (!target) return;
      if (field === "model" && (!target.name || target.name === target.model))
        target.name = String(value);
      if (field === "model" && (service === "tts" || service === "stt")) {
        const before = voiceModelOptions(speechOptions, target.model);
        const after = voiceModelOptions(speechOptions, String(value));
        if (after && after !== speechOptions?.fallback) {
          if (before?.formats.includes(target.response_format ?? "") && !after.formats.includes(target.response_format ?? ""))
            target.response_format = after.formats[0] ?? "";
          if (before?.languages.some(l => l.id === target.language) && !after.languages.some(l => l.id === target.language))
            target.language = "";
          if (!after.instructions) delete target.instructions;
          if (!after.speed) delete target.speed;
        }
      }
      Object.assign(target, { [field]: value });
      if (field === "name" && managed) target.user_name = String(value);
      if (field === "context_window") {
        target.context_window_source = value ? "manual" : "default";
        delete target.context_window_tokens;
        delete target.context_window_detected_at;
      }
    });
  const updateSearch = (field: string, value: unknown) =>
    mutateCatalog((next) => {
      const target = next.services.search.profiles.find(
        (p) => p.id === profile.id,
      );
      if (target) Object.assign(target, { [field]: value });
    });
  const chooseProvider = (id: string) => {
    const source = sources.find((p) => p.id === id);
    if (!source) return;
    const ref = providerAdapter(source, service, connectionTargets, providers);
    if (model) update("provider_ref", ref);
    else updateSearch("provider_ref", ref);
    setListed(null);
  };
  const list = (listed && listed.provider === provider?.id
      ? listed.models : provider?.source.discovery?.models || [])
      .filter(item => !item.services?.length || item.services.includes(service === "task" ? "llm" : service));
  const remove = async () => {
    await stageRegistry({ kind: "model", service, profile_id: profile.id, model_id: model?.id, delete: true });
    onRemoved();
  };

  return (
    <section
      aria-label={t("Model settings")}
      // `border-primary/35` compiled to no rule at all, so this pane
      // was drawing preflight's default grey border and read as unstyled.
      className="min-w-0 overflow-clip rounded-card border border-[color-mix(in_srgb,var(--primary)_35%,var(--border))]"
    >
      {/* Opaque on purpose: it stays put over the scrolling body. */}
      <header className="sticky top-14 z-10 border-b border-border bg-[color-mix(in_srgb,var(--primary)_4%,var(--background))] px-4 py-5 sm:px-6 lg:top-0">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-size-xs">
          <span className="font-label text-brand-text">
            {t("Currently configuring")}
          </span>
          <span className="text-muted-foreground">
            {t(SERVICE_TITLES[service])}
          </span>
          {!savedModel && (
            <span className="text-muted-foreground">
              · {t("Not saved")}
            </span>
          )}
        </div>
        <EditableRegistryName
          name={name}
          label={t(service === "search" ? "settings.serviceConfig.renameSearch" : "Rename model")}
          onChange={(value) =>
            model ? update("name", value) : updateSearch("display_name", value)
          }
        />
        <div className="mt-2 flex items-center gap-2 text-size-compact text-muted-foreground">
          <ProviderIcon provider={provider?.provider || "custom"} size={16} />
          <span className="break-all">
            {provider ? formatConfiguredProviderName(provider.provider, provider.name, uiLanguage) : t("Provider unavailable")}
          </span>
        </div>
        {model?.model && (
          <p className="mt-2 break-all font-mono text-size-xs text-muted-foreground">
            {model.model}
          </p>
        )}
      </header>
      <div className="space-y-6 p-4 sm:p-6">
        {service === "embedding" && model && <EmbeddingModelUsage key={JSON.stringify([profile.id, model.id])} profileId={profile.id} modelId={model.id} />}
        <div className="grid gap-x-5 gap-y-4 lg:grid-cols-2">
          <div className="space-y-2">
            <label className="block space-y-1.5 text-size-compact font-label">
              <span className="block">{t("Configured provider")}</span>
              <Select
                aria-label={t("Configured provider")}
                className="w-full"
                disabled={managed}
                value={provider?.id || ""}
                onChange={(next) => chooseProvider(String(next))}
                options={[
                  { value: "", label: t("Choose a provider"), disabled: true },
                  // A saved provider that is no longer offered stays selectable, so the
                  // current choice is never shown as blank.
                  ...(provider && !sources.some((p) => p.id === provider.id)
                    ? [{ value: provider.id, label: formatConfiguredProviderName(provider.provider, provider.name, uiLanguage) }]
                    : []),
                  ...providerOptions(visible, declared, uiLanguage, t),
                ]}
              />
            </label>
            {service !== "search" && sources.some(source => !declared(source) && source.id !== provider?.id) && <label className="flex items-center gap-2 text-size-compact">
              <input type="checkbox" checked={custom} disabled={managed} onChange={e => setCustom(e.target.checked)} />
              {t("settings.serviceConfig.custom")}
            </label>}
            {/* Why the test below matters more here: nothing vouches for this
                pairing yet, so say what request it will actually make. */}
            {provider && !declared(provider) && (
              <p className="text-size-compact leading-relaxed text-muted-foreground">
                {t(
                  service === "search"
                    ? "settings.serviceConfig.unsupportedSearch"
                    : service === "videogen" ? "settings.serviceConfig.video" : "settings.serviceConfig.providers",
                )}
              </p>
            )}
            <Link
              href={`/settings/connections${provider ? `?provider=${encodeURIComponent(provider.id)}` : ""}`}
              className="inline-block text-size-compact text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground"
            >
              {t("Manage provider connection")}
            </Link>
          </div>
          {model && (
            <div className="space-y-2">
              <RegistryModelIdField
                label={t(speechProvider === "volcengine_speech" && service === "tts" ? "Model / resource ID" : "Model ID")}
                value={model.model}
                options={[...new Set([...(speechOptions?.models.map(m => m.id) ?? []), ...list.map((item) => item.id)])]}
                disabled={managed}
                onChange={(value) => update("model", value)}
                placeholder={t("Choose a listed model or enter a model ID")}
              />
              <p className="text-size-compact leading-relaxed text-muted-foreground">
                {t(
                  "The display name is used in chat. Double-click the name above or use the edit button to rename it.",
                )}
              </p>
            </div>
          )}
          {service === "search" && (
            <div className="space-y-2">
              <RegistryField
                label={t("Maximum results")}
                type="number"
                value={String(profile.max_results ?? 5)}
                onChange={(value) =>
                  updateSearch(
                    "max_results",
                    Math.max(1, Math.min(10, Number(value) || 5)),
                  )
                }
              />
              <p className="text-size-compact leading-relaxed text-muted-foreground">
                {t(
                  "Search APIs use an engine configuration rather than a model ID or context window.",
                )}
              </p>
            </div>
          )}
        </div>
        {model && provider && !managed && service !== "search" && (
          <details open={service === "llm" || service === "task" || service === "embedding"}>
          <summary className="mb-3 cursor-pointer text-size-compact text-muted-foreground">{t("settings.serviceConfig.discovery")}</summary>
          <RegistryProbe
            input={providerProbeInput(
              provider,
              providers[provider.service || "llm"]?.find(
                (p) => p.value === provider.provider,
              )?.base_url ||
                providers[service]?.find((p) => p.value === provider.provider)
                  ?.base_url,
            )}
            discovery={provider.source.discovery}
            listing
            onResult={(result) =>
              setListed({ provider: provider.id, models: result.models })
            }
          />
          </details>
        )}
        {service === "tts" && model && <VoiceDiscoveryField profileId={profile.id} modelId={model.id} value={model.voice || ""} update={value => update("voice", value)} disabled={managed} />}
        {model && (service === "tts" || service === "stt") ? (
          <VoiceModelFields service={service} provider={speechProvider} model={model}
            options={speechOptions} preset={speechPreset} update={update} disabled={managed} />
        ) : model && <ModelParameters service={service} model={model} update={update} managed={managed} />}
        {service === "tts" && model ? <VoicePreviewPanel profileId={profile.id} modelId={model.id} maxChars={Math.min(500, speechPreset?.max_input_chars ?? 500)} /> : (service === "search" || service === "stt" || service === "imagegen" || service === "videogen") ? <ServicePreviewPanel service={service} profile={profile} model={model} /> : <ModelTestPanel service={service} profile={profile} model={model} />}
        {(service === "search" || service === "imagegen" || service === "videogen") && <p className="text-size-compact leading-relaxed text-muted-foreground">
          {t("settings.serviceConfig.tools")} {" "}
          <Link href="/settings/tools" className="underline underline-offset-4">{t("settings.serviceConfig.openTools")}</Link>
        </p>}
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">

          <button
            type="button"
            disabled={applying || !savedModel || Boolean(active)}
            onClick={() =>
              void stageRegistry({
                kind: "default",
                service,
                profile_id: profile.id,
                model_id: model?.id,
              })
            }
            className={registryButton}
          >
            {active && <Check size={13} />}{" "}
            {t(active ? (service === "search" ? "settings.serviceConfig.defaultSearch" : "Default model") : "Set as default")}
          </button>
          <Tooltip label={assignedToTask ? t("Choose another background task model before removing this model.") : t(service === "search" ? "settings.serviceConfig.removeSearch" : "Remove model")} side="top">
            <button
              type="button"
              aria-label={t(service === "search" ? "settings.serviceConfig.removeSearch" : "Remove model")}
              disabled={applying || managed || assignedToTask}
              onClick={() => void remove()}
              className={`${registryDanger} ml-auto`}
            >
              <Trash2 size={14} />
            </button>
          </Tooltip>
        </div>
      </div>
    </section>
  );
}

function ModelParameters({
  service,
  model,
  update,
  managed,
}: {
  service: ServiceName;
  model: CatalogModel;
  update: (field: keyof CatalogModel, value: unknown) => void;
  managed: boolean;
}) {
  const { t } = useTranslation();
  const contextId = useId();
  const language = service === "llm" || service === "task";
  const fields: [keyof CatalogModel, string][] =
    service === "embedding"
      ? [
          ["dimension", "Dimensions"],
          ["supported_dimensions", "Supported dimensions"],
        ]
      : service === "tts"
        ? [
            ["voice", "Voice"],
            ["response_format", "Response format"],
          ]
        : service === "stt"
          ? [["language", "Language"]]
          : service === "imagegen"
            ? [
                ["size", "Image size"],
                ["quality", "Quality"],
                ["style", "Style"],
                ["response_format", "Response format"],
              ]
            : service === "videogen"
              ? [
                  ["aspect_ratio", "Aspect ratio"],
                  ["duration", "Duration (seconds)"],
                  ["resolution", "Resolution"],
                ]
              : [];
  return (
    <div className="space-y-4">
      {language && (
        <div className="space-y-4">
          {/* Two knobs of the same kind, so they sit side by side instead of
              stacking into one more column of full-width inputs. */}
          <div className="grid gap-x-5 gap-y-4 lg:grid-cols-2">
            <div className="space-y-2">
              {/* The heading *is* this field's label. It used to sit above a
                  second one that said the same thing, which read as a repeat
                  and — the visible part — pushed this input a whole label row
                  below the select beside it, so the pair never lined up. */}
              <div className="space-y-1.5">
                <div className="flex min-h-5 flex-wrap items-center justify-between gap-2">
                  <label htmlFor={contextId} className="text-size-compact font-label">
                    {t("Context length (tokens)")}
                  </label>
                  <button
                    type="button"
                    onClick={() => update("context_window", "")}
                    disabled={
                      managed ||
                      !(model.context_window || model.context_window_tokens)
                    }
                    className="rounded-control text-size-compact text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground disabled:opacity-40 disabled:hover:text-muted-foreground"
                  >
                    {t("Use default")}
                  </button>
                </div>
                <input
                  id={contextId}
                  type="number"
                  className={inputClass}
                  value={
                    model.context_window ??
                    String(model.context_window_tokens || "")
                  }
                  disabled={managed}
                  onChange={(e) => update("context_window", e.target.value)}
                  placeholder={t("Default")}
                />
              </div>
              <p className="text-size-compact leading-relaxed text-muted-foreground">
                {t(
                  "Keep the default, enter a custom value, or use the detected value after testing. Testing does not overwrite your choice.",
                )}
              </p>
            </div>
            <div className="space-y-1.5">
              <p className="flex min-h-5 items-center text-size-compact font-label">
                {t("Reasoning effort")}
              </p>
              <Select
                aria-label={t("Reasoning effort")}
                className="w-full"
                value={model.reasoning_effort || ""}
                onChange={(next) => update("reasoning_effort", String(next))}
                options={[
                  { value: "", label: t("Default") },
                  ...[
                    ...new Set([
                      ...(model.codex_supported_reasoning_levels || [
                        "none",
                        "minimal",
                        "low",
                        "medium",
                        "high",
                        "xhigh",
                        "max",
                      ]),
                      ...(model.reasoning_effort ? [model.reasoning_effort] : []),
                    ]),
                  ].map((v) => ({ value: v, label: v })),
                ]}
              />
            </div>
          </div>
          <details className={`p-3.5 ${subPanelClass}`}>
            <summary className="cursor-pointer select-none rounded-control text-size-compact font-label marker:text-muted-foreground">
              {t("Model capabilities")}
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {(["tools", "vision", "json_output", "reasoning"] as const).map(
                (key) => (
                  <label key={key} className="space-y-1.5 text-size-compact">
                    <span className="block">
                      {t(
                        {
                          tools: "Tool calling",
                          vision: "Vision",
                          json_output: "JSON output",
                          reasoning: "Reasoning",
                        }[key],
                      )}
                    </span>
                    <Select
                      className="w-full"
                      disabled={managed}
                      value={
                        model.capabilities?.[key] === undefined
                          ? "auto"
                          : String(model.capabilities[key])
                      }
                      onChange={(next) => {
                        const capabilities = { ...model.capabilities };
                        if (next === "auto") delete capabilities[key];
                        else capabilities[key] = next === "true";
                        update("capabilities", capabilities);
                      }}
                      options={[
                        { value: "auto", label: t("Auto") },
                        { value: "true", label: t("Supported") },
                        { value: "false", label: t("Not supported") },
                      ]}
                    />
                  </label>
                ),
              )}
            </div>
          </details>
        </div>
      )}
      {!!fields.length && (
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map(([field, label]) => (
            <RegistryField
              key={field}
              label={t(label)}
              value={String(model[field] ?? "")}
              onChange={(v) => update(field, v)}
              placeholder={t("Default")}
            />
          ))}
        </div>
      )}
      {service === "embedding" && (
        <label className="block space-y-1.5 text-size-compact font-label">
          <span className="block">{t("Send dimensions in embedding requests")}</span>
          <Select
            aria-label={t("Send dimensions in embedding requests")}
            className="w-full"
            value={
              typeof model.send_dimensions === "boolean"
                ? String(model.send_dimensions)
                : "auto"
            }
            onChange={(next) =>
              update(
                "send_dimensions",
                next === "auto" ? null : next === "true",
              )
            }
            options={[
              { value: "auto", label: t("Auto") },
              { value: "true", label: t("Enabled") },
              { value: "false", label: t("Disabled") },
            ]}
          />
        </label>
      )}
      {managed && (
        <p className="text-size-compact text-muted-foreground">
          {t(
            "This signed-in provider manages model IDs, context, and capabilities. You can rename the model and choose its reasoning effort.",
          )}
        </p>
      )}
    </div>
  );
}
