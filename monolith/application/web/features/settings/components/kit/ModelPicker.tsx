"use client";

import { useTranslation } from "react-i18next";

import { selectClass } from "@/features/settings/components/shared";
import type { Catalog, ServiceName } from "@/features/settings/store/SettingsStore";
import { flattenModels, modelProvider } from "@/lib/provider-registry";

/**
 * The kit model selector, built on the existing models surface: rows come
 * from `flattenModels` over the catalog (the same source the task-model and
 * model workspaces use), labelled "model · provider". The picked value is
 * the registry row key (`service:profile:model`). Favourite/hide ordering
 * belongs to the chat picker (item 114), not here — this list is catalog
 * order. A stored value that no longer resolves renders as a disabled
 * option rather than silently switching to another model.
 */
export function ModelPicker({
  catalog,
  services,
  label,
  value,
  onChange,
  leading,
  disabled = false,
}: {
  catalog: Catalog;
  services: ServiceName[];
  label: string;
  value: string;
  onChange: (key: string) => void;
  /** Optional head option (e.g. "Follow the chat model") above the models. */
  leading?: { value: string; label: string };
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const rows = flattenModels(catalog, services).filter(
    (row) => row.service === "search" || row.model?.model,
  );
  const known =
    (leading !== undefined && value === leading.value) ||
    rows.some((row) => row.key === value);

  return (
    <select
      aria-label={label}
      className={`${selectClass} min-w-0 max-w-full py-1.5 text-size-compact`}
      disabled={disabled}
      value={known ? value : leading?.value ?? value}
      onChange={(event) => onChange(event.target.value)}
    >
      {leading && <option value={leading.value}>{leading.label}</option>}
      {!known && (
        <option value={value} disabled>
          {t("Selected model is unavailable — choose another")}
        </option>
      )}
      {rows.map((row) => (
        <option key={row.key} value={row.key}>
          {(row.model?.name || row.model?.model || row.profile.name)} ·{" "}
          {modelProvider(catalog, row.service, row.profile, row.model)?.name ||
            row.profile.provider ||
            t("Provider unavailable")}
        </option>
      ))}
    </select>
  );
}
