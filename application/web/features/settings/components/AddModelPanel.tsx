"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { formatConfiguredProviderName } from "@/lib/provider-branding";
import { SERVICE_TITLES, type ProviderSource } from "@/lib/provider-registry";
import type { ServiceName } from "@/features/settings/store/SettingsStore";
import { Select, type SelectProps } from "@/shared/ui/antd";

import { registryButton, registryPrimary } from "./RegistryControls";
import { subPanelClass } from "./shared";
import { PAGE_SERVICES, type ModelPage } from "../model/modelWorkspaceTypes";

/**
 * Provider choices for the kit Select. Known adapters come first, then explicitly
 * requested custom connections; antd draws each `{ label, options }` entry as a group.
 */
export function providerOptions(
  sources: ProviderSource[],
  declared: (source: ProviderSource) => boolean,
  uiLanguage: string,
  t: (key: string) => string,
): NonNullable<SelectProps["options"]> {
  const option = (p: ProviderSource) => ({
    value: p.id,
    label: formatConfiguredProviderName(p.provider, p.name, uiLanguage),
  });
  const unverified = sources.filter((source) => !declared(source));
  if (!unverified.length) return sources.map(option);
  const known = sources.filter(declared);
  return [
    ...(known.length > 0
      ? [{ label: t("Supported for this model type"), options: known.map(option) }]
      : []),
    {
      label: t("Not on record — verify with the model test"),
      options: unverified.map(option),
    },
  ];
}

/**
 * The add flow. It lives in the detail pane, opposite the list, because that is
 * the one place on the page that means "what you are configuring right now" —
 * and only one thing can be there at a time.
 */
export function AddModelPanel({
  page,
  service,
  onService,
  provider,
  onProvider,
  sources,
  declared,
  onCreate,
  onCancel,
}: {
  page: ModelPage;
  service: ServiceName;
  onService: (value: ServiceName) => void;
  provider: string;
  onProvider: (value: string) => void;
  sources: ProviderSource[];
  declared: (source: ProviderSource) => boolean;
  onCreate: () => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const uiLanguage = i18n?.resolvedLanguage ?? i18n?.language ?? "en";
  const [custom, setCustom] = useState(false);
  const visible = sources.filter(source => declared(source) || (service !== "search" && custom && source.source.service_overrides?.[service === "task" ? "llm" : service]?.enabled !== false));
  const title = t(
    page === "search" ? "Add search configuration" : "Add model",
  );
  return (
    <section aria-label={title} className={`min-w-0 p-5 ${subPanelClass}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-strong">{title}</h3>
        <Link
          href="/settings/connections"
          className="shrink-0 text-size-compact text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground"
        >
          {t("Manage providers")}
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {(page === "voice" || page === "multimodal") && (
          <label className="space-y-1.5 text-size-compact font-label">
            <span className="block">{t("Model type")}</span>
            <Select
              aria-label={t("Model type")}
              className="w-full"
              value={service}
              onChange={(next) => onService(String(next) as ServiceName)}
              options={PAGE_SERVICES[page].map((s) => ({
                value: s,
                label: t(SERVICE_TITLES[s]),
              }))}
            />
          </label>
        )}
        <label className="space-y-1.5 text-size-compact font-label">
          <span className="block">{t("Configured provider")}</span>
          <Select
            aria-label={t("Configured provider")}
            className="w-full"
            value={provider}
            onChange={(next) => onProvider(String(next))}
            options={[
              { value: "", label: t("Choose a provider") },
              ...providerOptions(visible, declared, uiLanguage, t),
            ]}
          />
        </label>
      </div>
      {service !== "search" && sources.some(source => !declared(source)) && <label className="mt-3 flex items-center gap-2 text-size-compact">
        <input type="checkbox" checked={custom} onChange={e => { setCustom(e.target.checked); onProvider(""); }} />
        {t("settings.serviceConfig.custom")}
      </label>}
      <p className="mt-3 text-size-compact leading-relaxed text-muted-foreground">
        {t(service === "search" ? "settings.serviceConfig.search" : service === "videogen" ? "settings.serviceConfig.video" : "settings.serviceConfig.providers")}
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[color-mix(in_srgb,var(--border)_70%,transparent)] pt-4">
        <button
          type="button"
          disabled={!provider || !visible.some(source => source.id === provider)}
          onClick={onCreate}
          className={registryPrimary}
        >
          {t("Continue")}
        </button>
        <button type="button" onClick={onCancel} className={registryButton}>
          {t("Cancel")}
        </button>
      </div>
    </section>
  );
}
