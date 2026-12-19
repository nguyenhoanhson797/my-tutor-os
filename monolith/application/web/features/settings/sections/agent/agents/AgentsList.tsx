"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, InlineAlert, StatusChip } from "@/shared/ui";
import type { ProviderProfile } from "@/lib/agent-settings";
import {
  agentModesErrorKind,
  agentModesFieldErrors,
  type AgentCard,
  type AgentModesApi,
  type BindingTarget,
} from "@/lib/agent-modes";
import { ModeModelPicker } from "../modes/ModeModelPicker";
import { agentSourceLabel, bindingTarget as toTarget, reasonLabel } from "../modes/reasons";

/**
 * The agent list: the built-in agents (read-only, behind a disclosure) and the
 * caller's own agents with the two writes this page has — the enable switch and
 * the model row. Creating, editing and deleting an agent are not on this page;
 * an own agent's AGENT.md is shown read-only.
 */
export function AgentsList({
  api,
  agents,
  profiles,
  canEdit,
  onSaved,
}: {
  api: AgentModesApi;
  agents: AgentCard[];
  profiles: ProviderProfile[];
  canEdit: boolean;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [builtinsOpen, setBuiltinsOpen] = useState(false);
  const builtins = agents.filter((agent) => agent.builtin);
  const own = agents.filter((agent) => !agent.builtin);

  return (
    <div className="grid gap-4">
      {own.length === 0 ? (
        <p className="text-size-compact text-muted-foreground">
          {t("You have no agents of your own yet.")}
        </p>
      ) : (
        own.map((agent) => (
          <AgentRow
            key={agent.key}
            api={api}
            agent={agent}
            profiles={profiles}
            canEdit={canEdit}
            onSaved={onSaved}
          />
        ))
      )}

      {builtins.length ? (
        <div className="grid gap-3">
          <button
            type="button"
            aria-expanded={builtinsOpen}
            aria-controls="builtin-agents"
            onClick={() => setBuiltinsOpen(!builtinsOpen)}
            className="flex w-full items-center justify-between gap-4 rounded-control px-1 py-2 text-left text-size-compact font-label text-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span>{t("Built-in agents")}</span>
            <ChevronDown
              aria-hidden
              className={`size-4 shrink-0 text-muted-foreground transition-transform ${
                builtinsOpen ? "rotate-180" : ""
              }`}
            />
          </button>
          {builtinsOpen ? (
            <ul id="builtin-agents" className="grid gap-3">
              {builtins.map((agent) => (
                <li key={agent.key} className="grid gap-2 rounded-card border border-border/60 p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-size-compact font-label text-foreground">{agent.name}</span>
                    <StatusChip tone={agent.available ? "success" : "warning"}>
                      {agent.available ? t("Available") : reasonLabel(t, agent.effective.reason)}
                    </StatusChip>
                  </div>
                  <p className="text-size-micro text-muted-foreground">{agent.description}</p>
                  <Chips label={t("Tools")} values={agent.tools} />
                  <Chips label={t("Skills")} values={agent.skills} />
                  <Chips label={t("Modes")} values={agent.modes} />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Chips({ label, values }: { label: string; values: string[] }) {
  const { t } = useTranslation();
  if (!values.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-size-micro text-muted-foreground">
      <span className="font-label">{label}</span>
      {values.map((value) => (
        <StatusChip key={value} tone="neutral">
          {value}
        </StatusChip>
      ))}
      {values.length === 0 ? <span>{t("none")}</span> : null}
    </div>
  );
}

function AgentRow({
  api,
  agent,
  profiles,
  canEdit,
  onSaved,
}: {
  api: AgentModesApi;
  agent: AgentCard;
  profiles: ProviderProfile[];
  canEdit: boolean;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(agent.enabled);
  const [target, setTarget] = useState<BindingTarget | null>(toTarget(agent.binding));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);

  const changed =
    target == null
      ? agent.binding != null
      : agent.binding == null ||
        agent.binding.provider_id !== target.provider_id ||
        agent.binding.model !== target.model;

  function reportFailure(failure: unknown) {
    const field = Object.values(agentModesFieldErrors(failure))[0];
    if (field) setError(reasonLabel(t, field));
    else if (agentModesErrorKind(failure) === "unavailable")
      setError(reasonLabel(t, "mode_model_unconfigured"));
    else setError(t("The setting was not saved. Try again."));
  }

  async function toggleSource() {
    // The list carries the document; the view never fetches a second copy.
    setSourceOpen(!sourceOpen);
  }

  async function toggle() {
    const next = !enabled;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const saved = await api.setAgentEnabled(agent.name, next);
      setEnabled(saved.enabled);
      onSaved();
    } catch (failure) {
      reportFailure(failure);
    } finally {
      setBusy(false);
    }
  }

  async function saveModel() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      if (target == null) await api.clearAgentModel(agent.name);
      else
        await api.setAgentModel(agent.name, {
          provider_id: target.provider_id,
          model: target.model,
          params: null,
        });
      setNote(t("Saved"));
      onSaved();
    } catch (failure) {
      reportFailure(failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label={agent.name}
      className="grid gap-3 rounded-card border border-border/60 p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={t("Enable {{name}}", { name: agent.name })}
            disabled={!canEdit || busy}
            onClick={() => void toggle()}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas ${
              enabled ? "bg-success" : "bg-border"
            } ${canEdit && !busy ? "" : "opacity-50"}`}
          >
            <span
              aria-hidden
              className={`absolute inline-block size-5 rounded-full bg-canvas shadow-control transition-[left] duration-150 ${
                enabled ? "left-1/2" : "left-0.5"
              }`}
            />
          </button>
          <span className="text-size-compact font-label text-foreground">{agent.name}</span>
        </div>
        <StatusChip tone={agent.available && enabled ? "success" : "warning"}>
          {agent.available && enabled ? t("Available") : reasonLabel(t, agent.effective.reason)}
        </StatusChip>
      </div>
      <p className="text-size-micro text-muted-foreground">{agent.description}</p>
      <p className="text-size-micro text-muted-foreground">
        {agent.effective.model
          ? t("Running on {{model}}. {{source}}", {
              model: agent.effective.model,
              source: agentSourceLabel(t, agent.effective.source),
            })
          : agentSourceLabel(t, agent.effective.source)}
      </p>

      <ModeModelPicker
        label={agent.name}
        profiles={profiles}
        providerId={target?.provider_id ?? ""}
        model={target?.model ?? ""}
        leading={t("Inherit")}
        reason={agent.effective.reason}
        disabled={!canEdit || busy}
        onChange={(next) => {
          setTarget(next);
          setNote(null);
          setError(null);
        }}
      />

      <Chips label={t("Tools")} values={agent.tools} />
      <Chips label={t("Skills")} values={agent.skills} />
      <Chips label={t("Modes")} values={agent.modes} />

      <div className="flex flex-wrap items-center gap-3">
        {canEdit ? (
          <Button
            type="button"
            size="sm"
            disabled={!changed || busy}
            loading={busy}
            onClick={() => void saveModel()}
            aria-label={t("Save {{name}} model", { name: agent.name })}
          >
            {t("Save")}
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="secondary"
          aria-expanded={sourceOpen}
          aria-controls={`agent-source-${agent.key}`}
          onClick={() => void toggleSource()}
        >
          {t("View AGENT.md")}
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

      {sourceOpen ? (
        <pre
          id={`agent-source-${agent.key}`}
          className="max-h-64 overflow-auto rounded-card border border-border/60 bg-muted/30 p-3 text-size-micro leading-relaxed text-foreground"
        >
          {agent.source_text || t("This AGENT.md is empty.")}
        </pre>
      ) : null}
    </section>
  );
}
