"use client";

import { scrollToSettingsElement } from "@/features/settings/navigation/settings-scroll";
import Tooltip from "@/shared/ui/Tooltip";
import { stageRegistryAction, type RegistryEdit } from "@/lib/provider-registry";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Check, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatConfiguredProviderName } from "@/lib/provider-branding";
import ProviderIcon from "@/features/settings/components/ProviderIcon";
import {
  useSettings,
  type CatalogModel,
  type CatalogProfile,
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
import { voiceModelOptions } from "@/lib/voice-settings";
import { VoiceDiscoveryField } from "./VoiceDiscoveryField";
import { VoiceModelFields } from "./VoiceModelFields";
import { VoicePreviewPanel } from "./VoicePreviewPanel";
import { ServicePreviewPanel } from "./ServicePreviewPanel";
import { ModelTestPanel } from "./ModelTestPanel";
import EmbeddingModelUsage from "./EmbeddingModelUsage";
import {
  EditableRegistryName,
  RegistryField,
  RegistryModelIdField,
  RegistryProbe,
  registryButton,
  registryDanger,
  registryPrimary,
} from "./RegistryControls";
import { inputClass, subPanelClass } from "./shared";
import { Select, type SelectProps } from "@/shared/ui/antd";
import {
  WorkspaceDetailEmpty,
  WorkspaceRail,
  WorkspaceSplit,
  workspaceCardClass,
} from "./WorkspaceShell";

import { randomUuid } from "@/lib/random-uuid";
// Client-only gate: the server snapshot is false, so hydration renders the same
// markup the server sent, and the client-side logic runs after mount.
const subscribeToNothing = () => () => {};
const isMountedOnClient = () => true;
const isRenderedOnServer = () => false;

export function ModelsWorkspace({
  page,
  initialService,
}: {
  page: ModelPage;
  initialService?: ServiceName;
}) {
  const { t, i18n } = useTranslation();
  const uiLanguage = i18n?.resolvedLanguage ?? i18n?.language ?? "en";
  const {
    draft,
    providers,
    connectionTargets,
    catalogEditable,
    mutateCatalog,
  } = useSettings();
  const services = PAGE_SERVICES[page];
  const rows = flattenModels(draft, services);
  const editorRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newService, setNewService] = useState<ServiceName>(
    initialService && services.includes(initialService) ? initialService : services[0],
  );
  const [newProvider, setNewProvider] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  // Resolve old profile links after the settings payload arrives (each time the
  // row count changes). Adjusted while rendering; the client-only mount gate keeps
  // the hydrating render identical to the server output.
  const mounted = useSyncExternalStore(
    subscribeToNothing,
    isMountedOnClient,
    isRenderedOnServer,
  );
  const [resolvedRowCount, setResolvedRowCount] = useState<number | null>(null);
  if (mounted && resolvedRowCount !== rows.length) {
    setResolvedRowCount(rows.length);
    const params = new URLSearchParams(window.location.search);
    const profileId = params.get("profile");
    if (profileId)
      setSelected(
        (current) =>
          current || rows.find((r) => r.profile.id === profileId)?.key || null,
      );
  }
  // Below xl the detail pane sits under the rail, so anything that changes what
  // it shows has to bring it into view.
  const revealDetail = () => {
    if (window.matchMedia("(max-width: 1279px)").matches)
      requestAnimationFrame(() =>
        scrollToSettingsElement(editorRef.current),
      );
  };
  const selectModel = (key: string) => {
    setSelected(key);
    setAdding(false);
    revealDetail();
  };
  const selectedRow = rows.find((r) => r.key === selected);
  // Providers and models can be created together in the same draft.
  const sources = providerRegistry(draft);
  const declared = (source: ProviderSource, service: ServiceName) =>
    providerServiceSupport(source, service, connectionTargets, providers).enabled;
  // Keep compatible custom connections available behind an explicit choice.
  const selectable = sources.filter(
    (source) => !("managed_by" in source.source && source.source.managed_by),
  );
  const start = () => {
    setAdding(true);
    revealDetail();
    const preferred = new URLSearchParams(window.location.search).get(
      "provider",
    );
    if (preferred && selectable.some((p) => p.id === preferred))
      setNewProvider(preferred);
  };
  const create = () => {
    const source = selectable.find((p) => p.id === newProvider);
    if (!source) return;
    const profileId = `${newService}-profile-${randomUuid()}`;
    const modelId = `${newService}-model-${randomUuid()}`;
    const ref = providerAdapter(
      source,
      newService,
      connectionTargets,
      providers,
    );
    const target = providers[newService]?.find((p) => p.value === ref.binding);
    const model = target?.default_model || "";
    mutateCatalog((next) => {
      const profile: CatalogProfile = {
        id: profileId,
        name: source.name,
        binding: ref.binding,
        provider: newService === "search" ? ref.binding : undefined,
        provider_ref: ref,
        api_key: "",
        base_url: "",
        api_version: "",
        models:
          newService === "search"
            ? []
            : [
                {
                  id: modelId,
                  model,
                  name: model,
                  provider_ref: ref,
                  ...(newService === "tts"
                    ? {
                        voice: "",
                        response_format: voiceModelOptions(target?.voice_options, target?.default_model || "")?.formats[0] || "mp3",
                      }
                    : {}),
                },
              ],
      };
      if (newService === "search") profile.display_name = source.name;
      next.services[newService].profiles.push(profile);
    });
    setSelected(
      newService === "search"
        ? `${newService}:${profileId}`
        : `${newService}:${profileId}:${modelId}`,
    );
    setAdding(false);
    setQuery("");
    setFilter("all");
  };
  if (!catalogEditable)
    return (
      <p className="text-sm text-muted-foreground">
        {t("Only administrators can manage models.")}
      </p>
    );
  const filtered = rows.filter(
    (row) =>
      (filter === "all" || row.service === filter) &&
      `${row.model?.name || row.profile.display_name || row.profile.name} ${row.model?.model || ""} ${modelProvider(draft, row.service, row.profile, row.model)?.name || ""}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const addLabel = t(
    page === "search" ? "Add search configuration" : "Add model",
  );
  // Without a provider there is nothing to list or configure, so the page is
  // the callout alone: no empty rail and no "Nothing selected" pane beside it.
  if (!sources.length)
    return (
      <div className="rounded-card border border-border p-panel text-size-compact">
        <p>
          {t(
            page === "search"
              ? "Add a search provider before adding search configurations."
              : "Add a provider before adding models.",
          )}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Link
            href="/settings/connections"
            className="text-size-compact underline underline-offset-4"
          >
            {t("Go to providers")}
          </Link>
          <Tooltip label={t("Add a provider first")} side="top">
            <button
              type="button"
              disabled
              className={`${registryButton} py-2`}
            >
              <Plus size={14} />
              {addLabel}
            </button>
          </Tooltip>
        </div>
      </div>
    );
  return (
    <div className="space-y-5">
      <WorkspaceSplit
        rail={
          <WorkspaceRail
            // The add action sits with the list it appends to. It used to head a
            // description row above the split that only repeated the page
            // description, costing a band of height and telling nobody anything.
            action={
              <button
                type="button"
                onClick={start}
                className={`${registryButton} w-full py-2`}
              >
                <Plus size={14} />
                {addLabel}
              </button>
            }
            search={{
              label: t(page === "search" ? "settings.serviceConfig.findSearch" : "Find model"),
              value: query,
              onChange: setQuery,
              placeholder: t(page === "search" ? "settings.serviceConfig.findSearch" : "Search by model or provider"),
            }}
            filter={
              page === "voice" || page === "multimodal" ? (
                <Select
                  aria-label={t("Filter model type")}
                  className="w-full"
                  value={filter}
                  onChange={(next) => setFilter(String(next))}
                  options={[
                    { value: "all", label: t("All model types") },
                    ...PAGE_SERVICES[page].map((s) => ({
                      value: s,
                      label: t(SERVICE_TITLES[s]),
                    })),
                  ]}
                />
              ) : undefined
            }
            empty={
              filtered.length
                ? undefined
                : rows.length
                  ? t(page === "search" ? "settings.serviceConfig.noSearchMatch" : "No models match your search.")
                  : t(page === "search" ? "settings.serviceConfig.noSearch" : "No models configured yet.")
            }
          >
            {filtered.map((row) => {
              const provider = modelProvider(
                draft,
                row.service,
                row.profile,
                row.model,
              );
              const bucket = draft.services[row.service];
              const isDefault =
                bucket.active_profile_id === row.profile.id &&
                (!row.model || bucket.active_model_id === row.model.id) &&
                (row.service !== "task" ||
                  (bucket.mode !== "inherit" && bucket.mode !== "reference"));
              const label =
                row.model?.name ||
                row.model?.model ||
                row.profile.display_name ||
                (row.model ? t("New model") : row.profile.name);
              const providerName = provider ? formatConfiguredProviderName(provider.provider, provider.name, uiLanguage) : t("Provider unavailable");
              const editing = !adding && row.key === selected;
              return (
                <button
                  key={row.key}
                  type="button"
                  aria-pressed={editing}
                  // The card leads with the model, because that is what you are
                  // looking for, but the accessible name keeps the provider
                  // first so the row still reads as "provider, model".
                  aria-label={`${providerName} ${label}${row.model?.model ? ` ${row.model.model}` : ""}`}
                  onClick={() => selectModel(row.key)}
                  className={workspaceCardClass(editing)}
                >
                  <span className="flex items-center gap-2">
                    <ProviderIcon
                      provider={provider?.provider || "custom"}
                      size={15}
                    />
                    <span className="min-w-0 flex-1 truncate text-size-sm font-label">
                      {label}
                    </span>
                    {isDefault && (
                      <span
                        className="inline-flex shrink-0 items-center gap-0.5 text-size-micro text-brand-text"
                      >
                        <Check size={13} />
                        {t(row.service === "search" ? "settings.serviceConfig.defaultSearch" : "Default model")}
                      </span>
                    )}
                  </span>
                  <span className="mt-1 flex items-center gap-1.5 pl-icon-indent-tight text-size-xs text-muted-foreground">
                    <span className="max-w-[45%] truncate">{providerName}</span>
                    {row.model?.model && (
                      <>
                        <span aria-hidden>·</span>
                        <span className="truncate">{row.model.model}</span>
                      </>
                    )}
                  </span>
                  {(page === "voice" || page === "multimodal" || row.service === "task") && (
                    <span className="mt-1.5 ml-icon-indent-tight inline-flex rounded-control bg-[color-mix(in_srgb,var(--muted)_70%,transparent)] px-1.5 py-0.5 text-size-micro text-muted-foreground">
                      {t(SERVICE_TITLES[row.service])}
                    </span>
                  )}
                </button>
              );
            })}
          </WorkspaceRail>
        }
        detail={
          <div ref={editorRef} className="min-w-0 scroll-mt-4">
            {/* One configuring surface at a time. The add form used to open as a
                band above the split while an existing model's editor kept
                rendering below it, so two things claimed to be "currently
                configuring". Cancel returns to whatever was open before. */}
            {adding ? (
              <AddModelPanel
                page={page}
                service={newService}
                onService={(value) => {
                  setNewService(value);
                  setNewProvider("");
                }}
                provider={newProvider}
                onProvider={setNewProvider}
                sources={selectable}
                declared={(source) => declared(source, newService)}
                onCreate={create}
                onCancel={() => setAdding(false)}
              />
            ) : selectedRow ? (
              <ModelEditor
                key={selectedRow.key}
                row={selectedRow}
                sources={selectable}
                declared={(source) => declared(source, selectedRow.service)}
                onRemoved={() => setSelected(null)}
              />
            ) : (
              <WorkspaceDetailEmpty
                icon={<SlidersHorizontal size={17} />}
                title={t("Nothing selected")}
                hint={t(
                  page === "search" ? "settings.serviceConfig.selectSearch" : "Select a model to view its settings and connection test.",
                )}
              />
            )}
          </div>
        }
      />
    </div>
  );
}

import { AddModelPanel } from "./AddModelPanel";
import { ModelEditor } from "./ModelEditor";
import { PAGE_SERVICES, type ModelPage } from "./modelWorkspaceTypes";
export type { ModelPage } from "./modelWorkspaceTypes";


