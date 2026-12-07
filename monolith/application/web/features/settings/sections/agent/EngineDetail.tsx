"use client";

import { useState } from "react";
import { ChevronLeft } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Field, InlineAlert, NativeSelect } from "@/shared/ui";
import { inputClass } from "@/features/settings/components/shared";
import type { AgentBackend } from "@/lib/agent-backends";
import type { BackendPrefs } from "@/lib/agent-settings";
import {
  modeNote,
  rowDetail,
  rowState,
  rowStatus,
} from "./backendStatus";

/**
 * The right pane of the AI & Models page for one detected engine: the status
 * sentence, the owner's display name for the row, and the engine's own model
 * list with the tutor choice the row can save. The enable toggle lives on the
 * rail row, not here: the pane edits the engine, the rail offers it.
 */
export default function EngineDetail({
  backend,
  prefs,
  activeForTool,
  activeModel,
  busy,
  rowError,
  nameBusy,
  nameError,
  onUse,
  onUseProvider,
  onRetry,
  onSaveName,
  onBack,
}: {
  backend: AgentBackend;
  prefs: BackendPrefs;
  activeForTool: boolean;
  activeModel: string | null;
  busy: boolean;
  rowError: string | null;
  nameBusy: boolean;
  nameError: string | null;
  onUse: (backend: AgentBackend, model: string | null) => void;
  onUseProvider: () => void;
  onRetry: () => void;
  onSaveName: (backendId: string, name: string | null) => void;
  onBack?: () => void;
}) {
  const { t } = useTranslation();
  const state = rowState(backend);
  const status = rowStatus(state, t);
  const detail = rowDetail(state, backend, t);
  // A selectable engine that the owner turned off is withdrawn from the tutor
  // backend picker: the pane keeps its status but offers no choice to save.
  const selectable =
    (state === "ready" || state === "selectable_default") && prefs.enabled;
  const shownName = prefs.display_name ?? "";
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const draft = nameDraft ?? shownName;
  const nameUnsaved = nameDraft !== null && draft !== shownName;

  return (
    <div data-engine-detail={backend.id} className="grid gap-5">
      {onBack ? (
        <Button size="sm" variant="ghost" onClick={onBack} className="-ml-2 justify-self-start xl:hidden">
          <ChevronLeft aria-hidden className="size-4" />
          {t("Back")}
        </Button>
      ) : null}
      <section aria-label={t("Status")} className="grid gap-1.5">
        <h4 className="text-size-xs font-strong tracking-tight">{t("Status")}</h4>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-size-compact text-foreground">
          <span aria-hidden className={`inline-block size-2 rounded-full ${status.dot}`} />
          <span className={status.tone}>{status.label}</span>
          {backend.version ? (
            <span className="text-muted-foreground">
              {t("Version {{version}}", { version: backend.version })}
            </span>
          ) : null}
          {activeForTool ? (
            <span className="inline-flex items-center rounded-control bg-surface-muted px-1.5 py-0.5 text-size-caption text-foreground">
              {t("Used by your tutor")}
            </span>
          ) : null}
        </p>
        <p className="text-size-compact leading-relaxed text-muted-foreground">{detail}</p>
        {modeNote(backend, t) ? (
          <p className="text-size-compact text-muted-foreground">{modeNote(backend, t)}</p>
        ) : null}
        {backend.policy === "conditions" && backend.id === "claude" && backend.installed ? (
          <p className="text-size-compact text-muted-foreground">
            {t("Runs on your own install and sign-in.")}
          </p>
        ) : null}
      </section>

      {canRename(state) ? (
        <Field
          label={t("Display name")}
          hint={t(
            "Shown for this engine in the AI & Models list. The detected name stays the fallback.",
          )}
          error={nameError ?? undefined}
        >
          <input
            className={inputClass}
            value={draft}
            onChange={(event) => setNameDraft(event.target.value)}
            onBlur={() => {
              if (!nameUnsaved) return;
              onSaveName(backend.id, draft.trim() || null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && nameUnsaved) {
                event.preventDefault();
                onSaveName(backend.id, draft.trim() || null);
              }
            }}
            placeholder={backend.label}
            maxLength={80}
            autoComplete="off"
            aria-busy={nameBusy || undefined}
          />
        </Field>
      ) : null}

      {selectable ? (
        <SaveChoice
          key={`${backend.id}:${activeForTool ? "active" : "idle"}:${activeModel ?? ""}`}
          backend={backend}
          activeForTool={activeForTool}
          activeModel={activeModel}
          busy={busy}
          onUse={onUse}
          onUseProvider={onUseProvider}
        />
      ) : null}

      {state === "models_require_acp" ? (
        <NativeSelect
          aria-label={t("Model for {{tool}}", { tool: backend.label })}
          value=""
          options={[
            { value: "", label: t("Models appear once the app connects.") },
          ]}
          onChange={() => undefined}
          disabled
        />
      ) : null}

      {state === "pending" && backend.models.length > 0 ? (
        <div>
          <NativeSelect
            aria-label={t("Model for {{tool}}", { tool: backend.label })}
            value={backend.models[0]?.id ?? ""}
            options={backend.models.map((model) => ({
              value: model.id,
              label: model.label,
            }))}
            onChange={() => undefined}
            disabled
          />
          <p className="mt-1 text-size-caption text-muted-foreground">
            {t("Preview — this choice is not saved yet.")}
          </p>
        </div>
      ) : null}

      {state === "pending" && backend.models.length === 0 ? (
        <NativeSelect
          aria-label={t("Model for {{tool}}", { tool: backend.label })}
          value=""
          options={[{ value: "", label: t("Waiting on OpenAI") }]}
          onChange={() => undefined}
          disabled
        />
      ) : null}

      {state === "sign_in_unknown" ? (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          {t("Try again")}
        </Button>
      ) : null}

      {state === "error" ? (
        <InlineAlert
          tone="danger"
          appearance="plain"
          action={
            <Button size="sm" variant="secondary" onClick={onRetry}>
              {t("Try again")}
            </Button>
          }
        >
          {t("Couldn't read {{tool}}.", { tool: backend.label })}
        </InlineAlert>
      ) : null}

      {rowError ? (
        <InlineAlert tone="danger" appearance="plain">
          {rowError}
        </InlineAlert>
      ) : null}
    </div>
  );
}

/** A row the owner cannot use has no name worth editing on this page. */
function canRename(state: string): boolean {
  return state !== "error";
}

/**
 * The picker and its save, for a selectable row. Keyed by what is saved, so a
 * fresh choice (a save, a switch of the active backend) starts with an empty
 * draft instead of an effect resetting it.
 */
function SaveChoice({
  backend,
  activeForTool,
  activeModel,
  busy,
  onUse,
  onUseProvider,
}: {
  backend: AgentBackend;
  activeForTool: boolean;
  activeModel: string | null;
  busy: boolean;
  onUse: (backend: AgentBackend, model: string | null) => void;
  onUseProvider: () => void;
}) {
  const { t } = useTranslation();
  // The picker's unsaved choice; null means "show what is saved".
  const [draft, setDraft] = useState<string | null>(null);
  const chosen = draft ?? (activeForTool ? activeModel ?? "" : "");
  const hasModels = backend.models.length > 0;
  // A save is for a change: an active row with nothing to change keeps the
  // button visible but waiting, so the choice and the control stay in step.
  const unchanged = hasModels ? activeForTool && chosen === (activeModel ?? "") : activeForTool;
  // A backend that lists models saves one of them; a model-less backend (claude
  // before ACP) saves the tool's own model, so any non-busy change is savable.
  const canSave = !busy && !unchanged && (!hasModels || chosen !== "");
  const options = hasModels
    ? [
        { value: "", label: t("Choose a model…") },
        ...backend.models.map((model) => ({ value: model.id, label: model.label })),
      ]
    : [{ value: "", label: t("Use {{tool}}'s own model", { tool: backend.label }) }];

  return (
    <div className="grid gap-2">
      <NativeSelect
        aria-label={t("Model for {{tool}}", { tool: backend.label })}
        value={chosen}
        options={options}
        onChange={(value) => setDraft(value)}
        disabled={busy}
        className="w-full sm:max-w-xs"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          onClick={() => onUse(backend, hasModels ? chosen : null)}
          disabled={!canSave}
        >
          {t("Use for tutoring")}
        </Button>
        {activeForTool ? (
          <Button size="sm" variant="secondary" onClick={onUseProvider} disabled={busy}>
            {t("Use the API provider instead")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
