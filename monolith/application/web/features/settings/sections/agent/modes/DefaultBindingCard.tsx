"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Field, InlineAlert } from "@/shared/ui";
import type { ProviderProfile } from "@/lib/agent-settings";
import type { BindingTarget } from "@/lib/agent-modes";
import { type AgentBinding, type AgentModesApi } from "@/lib/agent-modes";
import { ModeModelPicker } from "./ModeModelPicker";
import { bindingTarget as toTarget } from "./reasons";

/**
 * The default binding: the model every mode and agent falls back to.
 *
 * It is a model fallback and nothing else. Which engine answers a turn is the
 * tutor strip in the provider library below, and the tutor backend is an engine
 * choice rather than a mode: saying that once here keeps the two from reading as
 * two competing "defaults".
 */
export function DefaultBindingCard({
  api,
  binding,
  profiles,
  canEdit,
  onSaved,
}: {
  api: AgentModesApi;
  binding: AgentBinding;
  profiles: ProviderProfile[];
  canEdit: boolean;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [target, setTarget] = useState<BindingTarget | null>(toTarget(binding));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const changed =
    target == null
      ? binding != null
      : binding == null ||
        binding.provider_id !== target.provider_id ||
        binding.model !== target.model;

  async function save() {
    if (!target) return;
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      await api.saveDefault({
        provider_id: target.provider_id,
        model: target.model,
        params: null,
      });
      setNote(t("Saved"));
      onSaved();
    } catch {
      setError(t("The setting was not saved. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label={t("Default model")}
      className="grid gap-4 rounded-card border border-border/60 p-4"
    >
      <h3 className="text-size-base font-strong tracking-tight text-foreground">
        {t("Default model")}
      </h3>
      <Field label={t("Model")} hint={t("Used by any mode or agent that names no model of its own.")}>
        <ModeModelPicker
          label={t("Default binding")}
          profiles={profiles}
          providerId={target?.provider_id ?? ""}
          model={target?.model ?? ""}
          leading={t("No default model")}
          disabled={!canEdit || busy}
          onChange={(next) => {
            setTarget(next);
            setNote(null);
            setError(null);
          }}
        />
      </Field>
      <p className="text-size-micro text-muted-foreground">
        {t(
          "The engine that answers a turn is chosen in the provider library below; this is only the model fallback.",
        )}
      </p>
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            size="sm"
            disabled={!changed || busy || !target}
            loading={busy}
            onClick={() => void save()}
          >
            {t("Save")}
          </Button>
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
        </div>
      ) : null}
    </section>
  );
}
