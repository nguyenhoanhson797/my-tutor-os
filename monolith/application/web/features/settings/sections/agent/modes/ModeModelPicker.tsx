"use client";

import { useTranslation } from "react-i18next";

import { selectClass } from "@/features/settings/components/shared";
import type { ProviderProfile } from "@/lib/agent-settings";
import type { BindingTarget } from "@/lib/agent-modes";
import { reasonLabel } from "./reasons";

/**
 * Provider-then-model for one mode, default or agent.
 *
 * The rows are the caller's own saved provider profiles, exactly as the provider
 * library below lists them: only an enabled profile with a saved key and its
 * listed models can be picked, because those are the only targets the server
 * accepts. A stored target that no longer resolves (the profile was disabled,
 * its key removed, the model delisted) renders as a disabled option that names
 * the reason — the same convention the kit's ModelPicker uses — so the page never
 * silently switches a setting to another model.
 *
 * The empty option is the caller's own leading option ("Follow the default" for
 * a mode, "Inherit" for an agent); this control does not decide what empty means.
 */
export function ModeModelPicker({
  label,
  profiles,
  providerId,
  model,
  leading,
  reason,
  disabled = false,
  onChange,
}: {
  /** The setting's name, used verbatim in both controls' accessible names. */
  label: string;
  profiles: ProviderProfile[];
  providerId: string;
  model: string;
  /** Shown as the first option; picking it reports an empty target. */
  leading: string;
  /** Machine reason why the stored target does not resolve. */
  reason?: string;
  disabled?: boolean;
  onChange: (target: BindingTarget | null) => void;
}) {
  const { t } = useTranslation();
  const usable = profiles.filter((profile) => profile.enabled && profile.has_key);
  const profile = usable.find((item) => item.id === providerId) ?? null;
  const models = profile?.models ?? [];
  const modelKnown = models.some((item) => item.model_id === model);

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <select
        aria-label={`${label} provider`}
        className={`${selectClass} min-w-0 max-w-full py-1.5 text-size-compact`}
        // A stored provider that no longer resolves stays selected: the closed
        // control then shows the disabled option that names the reason, instead
        // of reading as "Follow the default" and hiding a binding the server
        // still holds. An empty provider selects the caller's leading option.
        value={providerId}
        disabled={disabled || usable.length === 0}
        onChange={(event) => {
          const next = usable.find((item) => item.id === event.target.value);
          const first = next?.models[0]?.model_id ?? "";
          onChange(next ? { provider_id: next.id, model: first } : null);
        }}
      >
        <option value="">{leading}</option>
        {profile == null && providerId ? (
          <option value={providerId} disabled>
            {t("Selected provider is unavailable")} — {reasonLabel(t, reason)}
          </option>
        ) : null}
        {usable.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <select
        aria-label={`${label} model`}
        className={`${selectClass} min-w-0 max-w-full py-1.5 text-size-compact`}
        // Same rule as the provider control: a stored model that is no longer
        // listed stays selected so the closed control names the reason.
        value={profile ? model : ""}
        disabled={disabled || !profile || models.length === 0}
        onChange={(event) => {
          if (!profile) return;
          const chosen = event.target.value;
          if (!chosen) {
            onChange(null);
            return;
          }
          onChange({ provider_id: profile.id, model: chosen });
        }}
      >
        <option value="">{leading}</option>
        {profile && model && !modelKnown ? (
          <option value={model} disabled>
            {model} — {reasonLabel(t, reason)}
          </option>
        ) : null}
        {models.map((item) => (
          <option key={item.model_id} value={item.model_id}>
            {item.display_name ? `${item.display_name} · ${item.model_id}` : item.model_id}
          </option>
        ))}
      </select>
    </div>
  );
}
