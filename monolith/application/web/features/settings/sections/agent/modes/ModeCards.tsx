"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Field, InlineAlert } from "@/shared/ui";
import { inputClass } from "@/features/settings/components/shared";
import type { ProviderProfile } from "@/lib/agent-settings";
import {
  agentModesErrorKind,
  agentModesFieldErrors,
  type AgentModeCard,
  type AgentModePatch,
  type AgentModesApi,
  type BindingTarget,
} from "@/lib/agent-modes";
import { ModeModelPicker } from "./ModeModelPicker";
import { bindingTarget as toTarget, modeSourceLabel, reasonLabel } from "./reasons";

const MAX_GUIDELINE = 1400;
const MAX_DELEGATIONS = 10;

/**
 * The three mode cards (chat, build, teach), in the server's order.
 *
 * Each card is one resolver target: `main:<mode>`. A card shows the model the
 * mode actually runs on and where that came from (its own binding, the default,
 * or the mode itself when it does not resolve), the guideline the mode carries,
 * and its two config keys. Save sends only the fields that changed; "Clear
 * model" removes the mode's own binding so the mode follows the default again.
 *
 * The guideline is capped at the server's 1400 characters, and the counter is
 * the same number the route validates against, so a save cannot be refused for a
 * length the screen let through.
 */
export function ModeCards({
  api,
  modes,
  profiles,
  canEdit,
  onSaved,
}: {
  api: AgentModesApi;
  modes: AgentModeCard[];
  profiles: ProviderProfile[];
  canEdit: boolean;
  /** Reload this block after a write; the server's answer is the source of truth. */
  onSaved: () => void;
}) {
  return (
    <div className="grid gap-4">
      {modes.map((card) => (
        <ModeCard
          key={card.mode}
          api={api}
          card={card}
          profiles={profiles}
          canEdit={canEdit}
          onSaved={onSaved}
        />
      ))}
    </div>
  );
}

function ModeCard({
  api,
  card,
  profiles,
  canEdit,
  onSaved,
}: {
  api: AgentModesApi;
  card: AgentModeCard;
  profiles: ProviderProfile[];
  canEdit: boolean;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  // The card's own saved state: staging starts here and Reset returns here.
  const saved = {
    guideline: card.guideline,
    allowSubagents: card.config.allow_subagents,
    maxDelegations: card.config.max_delegations,
    target: toTarget(card.binding),
  };
  const [guideline, setGuideline] = useState(saved.guideline);
  const [allowSubagents, setAllowSubagents] = useState(saved.allowSubagents);
  const [maxDelegations, setMaxDelegations] = useState(saved.maxDelegations);
  const [target, setTarget] = useState<BindingTarget | null>(saved.target);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const guidelineChanged = guideline !== saved.guideline;
  const configChanged =
    allowSubagents !== saved.allowSubagents || maxDelegations !== saved.maxDelegations;
  const targetChangedNow =
    target == null
      ? saved.target != null
      : saved.target == null ||
        saved.target.provider_id !== target.provider_id ||
        saved.target.model !== target.model;
  const dirty = guidelineChanged || configChanged || targetChangedNow;

  const effectiveModel = card.effective.model;
  const unavailable = !effectiveModel;

  function reset() {
    setGuideline(saved.guideline);
    setAllowSubagents(saved.allowSubagents);
    setMaxDelegations(saved.maxDelegations);
    setTarget(saved.target);
    setError(null);
    setNote(null);
  }

  async function save() {
    const body: AgentModePatch = {};
    if (guidelineChanged) body.guideline = guideline.trim() ? guideline : null;
    if (configChanged) {
      body.config = { allow_subagents: allowSubagents, max_delegations: maxDelegations };
    }
    const clearBinding = targetChangedNow && target == null;
    if (targetChangedNow && target != null) {
      body.provider_id = target.provider_id;
      body.model = target.model;
    }
    if (!Object.keys(body).length && !clearBinding) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      if (Object.keys(body).length) await api.patchMode(card.mode, body);
      if (clearBinding) await api.clearModeBinding(card.mode);
      setNote(t("Saved"));
      onSaved();
    } catch (failure) {
      // 503 provider_unavailable is the resolver refusing the target, not a
      // broken page: name the field the server named, never the request body.
      const fields = agentModesFieldErrors(failure);
      const field = Object.values(fields)[0];
      if (field) setError(reasonLabel(t, field));
      else if (agentModesErrorKind(failure) === "unavailable")
        setError(reasonLabel(t, "mode_model_unconfigured"));
      else setError(t("The setting was not saved. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function clearModel() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await api.clearModeBinding(card.mode);
      setTarget(null);
      setNote(t("Follows the default now"));
      onSaved();
    } catch {
      setError(t("The setting was not saved. Try again."));
    } finally {
      setBusy(false);
    }
  }

  // The server's label is the key: it is a product noun ("Chat", "Build",
  // "Teach") and the English locale carries the same word, so a locale without
  // the key falls back to the server's own label rather than to a raw key.
  const name = t(card.label, { defaultValue: card.label });

  return (
    <section
      aria-label={name}
      className="grid gap-4 rounded-card border border-border/60 p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-size-base font-strong tracking-tight text-foreground">
          {name}
        </h3>
        <p className="text-size-micro text-muted-foreground">
          {effectiveModel
            ? modeSourceLabel(t, card.effective.source)
            : reasonLabel(t, card.effective.reason)}
        </p>
      </div>

      <Field
        label={t("Model")}
        hint={
          canEdit
            ? t("Only an enabled provider with a saved key can be picked.")
            : undefined
        }
      >
        <ModeModelPicker
          // The visible heading is translated; the control names keep the
          // server's own label so each mode's controls are addressable and
          // stable across locales (tests and the capture harness read them).
          label={`${card.label} mode`}
          profiles={profiles}
          providerId={target?.provider_id ?? ""}
          model={target?.model ?? ""}
          leading={t("Follow the default")}
          reason={card.effective.reason}
          disabled={!canEdit || busy}
          onChange={(next) => {
            setTarget(next);
            setNote(null);
            setError(null);
          }}
        />
      </Field>

      <p className="text-size-micro text-muted-foreground">
        {effectiveModel
          ? t("Running on {{model}}.", { model: effectiveModel })
          : t("No model resolves for this mode yet.")}
        {unavailable && card.effective.reason ? ` ${reasonLabel(t, card.effective.reason)}` : ""}
      </p>

      <Field
        label={t("Guideline")}
        hint={t("Extra instructions this mode follows, on top of the tutor's own.")}
      >
        <textarea
          aria-label={`${card.label} mode guideline`}
          className={`${inputClass} min-h-control-lg leading-relaxed`}
          value={guideline}
          maxLength={MAX_GUIDELINE}
          rows={4}
          disabled={!canEdit || busy}
          onChange={(event) => {
            setGuideline(event.target.value);
            setNote(null);
          }}
        />
      </Field>
      <p className="text-size-micro text-muted-foreground tabular-nums" aria-live="polite">
        {t("{{used}} of {{max}} characters", { used: guideline.length, max: MAX_GUIDELINE })}
      </p>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <label className="flex items-center gap-2 text-size-compact text-foreground">
          <button
            type="button"
            role="switch"
            aria-checked={allowSubagents}
            aria-label={`${card.label} mode allows sub-agents`}
            disabled={!canEdit || busy}
            onClick={() => {
              setAllowSubagents(!allowSubagents);
              setNote(null);
            }}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas ${
              allowSubagents ? "bg-success" : "bg-border"
            } ${canEdit && !busy ? "" : "opacity-50"}`}
          >
            <span
              aria-hidden
              className={`absolute inline-block size-5 rounded-full bg-canvas shadow-control transition-[left] duration-150 ${
                allowSubagents ? "left-1/2" : "left-0.5"
              }`}
            />
          </button>
          {t("Allow sub-agents")}
        </label>
        <div className="flex items-center gap-2 text-size-compact text-foreground">
          <label htmlFor={`${card.mode}-delegations`}>{t("Max delegations")}</label>
          <input
            id={`${card.mode}-delegations`}
            aria-label={`${card.label} mode max delegations`}
            className={`${inputClass} w-20 max-w-full py-1.5 text-size-compact`}
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_DELEGATIONS}
            step={1}
            value={maxDelegations}
            disabled={!canEdit || busy}
            onChange={(event) => {
              const next = Number(event.target.value);
              if (event.target.value.trim() === "" || Number.isNaN(next)) return;
              setMaxDelegations(Math.max(0, Math.min(MAX_DELEGATIONS, Math.trunc(next))));
              setNote(null);
            }}
          />
        </div>
      </div>

      <p className="text-size-micro text-muted-foreground">
        {t("Fixed tools: {{tools}}", { tools: card.fixed.tools.join(", ") || t("none") })}
      </p>

      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" disabled={!dirty || busy} loading={busy} onClick={() => void save()}>
            {t("Save")}
          </Button>
          <Button type="button" size="sm" variant="secondary" disabled={!dirty || busy} onClick={reset}>
            {t("Reset")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy || card.binding == null}
            onClick={() => void clearModel()}
            aria-label={`${card.label} mode clear model`}
          >
            {t("Clear model")}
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
