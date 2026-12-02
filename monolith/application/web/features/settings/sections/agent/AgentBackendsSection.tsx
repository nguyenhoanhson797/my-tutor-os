"use client";

import { type ComponentType, useEffect, useMemo, useState } from "react";
import { Bot } from "lucide-react";
import { useTranslation } from "react-i18next";

import { PlatformApiError } from "@/shared/api/platform";
import {
  Button,
  InlineAlert,
  NativeSelect,
  Skeleton,
  cn,
} from "@/shared/ui";
import { SettingSection } from "@/features/settings/components/shared";
import {
  ClaudeGlyph,
  CodexGlyph,
  GeminiGlyph,
  OpencodeGlyph,
} from "@/features/settings/components/agent-icons";
import {
  agentFieldErrors,
  createAgentSettingsApi,
} from "@/lib/agent-settings";
import type { AgentBackend } from "@/lib/agent-backends";
import type { AgentSettings, TutorBackend } from "@/lib/agent-settings";

type Load =
  | { status: "loading" }
  | { status: "absent" }
  | { status: "error" }
  | { status: "ready"; backends: AgentBackend[]; settings: AgentSettings | null };

type RowState =
  | "blocked"
  | "provider_guard"
  | "sign_in_unknown"
  | "pending"
  | "not_installed"
  | "signed_out"
  | "models_require_acp"
  | "ready"
  | "selectable_default"
  | "unavailable"
  | "no_models"
  | "error";

const PROVIDER_DEFAULT: TutorBackend = { kind: "provider" };

/**
 * The own-account backends the product detected on this computer. Each row is
 * one tool with the models that tool reported, never a provider or key form.
 *
 * The page mounts this only when `NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS` is on,
 * and a 404 from the route (its own flag off) renders nothing. A row the server
 * marks `selectable` can be chosen as the tutor's backend and saved; every
 * other row keeps its honest reason (not installed, signed out, policy, error)
 * and offers no picker.
 */
export default function AgentBackendsSection() {
  const { t } = useTranslation();
  const api = useMemo(() => createAgentSettingsApi(), []);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    // The choice lives in the agent settings; the rows come from detection. A
    // 404 from the backends route means the deployment has it off: render
    // nothing, exactly as before the section existed.
    Promise.allSettled([
      api.load(controller.signal),
      api.loadBackends(controller.signal),
    ]).then(([settingsResult, backendsResult]) => {
      if (!active) return;
      if (
        backendsResult.status === "rejected" &&
        backendsResult.reason instanceof PlatformApiError &&
        backendsResult.reason.status === 404
      ) {
        setLoad({ status: "absent" });
        return;
      }
      if (settingsResult.status === "rejected" || backendsResult.status === "rejected") {
        setLoad({ status: "error" });
        return;
      }
      setLoad({
        status: "ready",
        backends: backendsResult.value,
        settings: settingsResult.value,
      });
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [api, attempt]);

  if (load.status === "absent") return null;

  const retry = () => {
    setLoad({ status: "loading" });
    setAttempt((value) => value + 1);
  };

  const active: TutorBackend =
    load.status === "ready"
      ? load.settings?.tutor_backend ?? PROVIDER_DEFAULT
      : PROVIDER_DEFAULT;

  const useBackend = async (backend: AgentBackend, model: string | null) => {
    setBusyKey(backend.id);
    setRowErrors((errors) => ({ ...errors, [backend.id]: "" }));
    try {
      const updated = await api.saveSettings({
        tutor_backend: { kind: "cli", id: backend.id, model },
      });
      setLoad((current) =>
        current.status === "ready" ? { ...current, settings: updated } : current,
      );
    } catch (error: unknown) {
      setRowErrors((errors) => ({
        ...errors,
        [backend.id]: saveErrorMessage(error, backend.label, t),
      }));
    } finally {
      setBusyKey(null);
    }
  };

  const useProvider = async () => {
    setBusyKey("provider");
    setRowErrors({});
    try {
      const updated = await api.saveSettings({ tutor_backend: { kind: "provider" } });
      setLoad((current) =>
        current.status === "ready" ? { ...current, settings: updated } : current,
      );
    } catch (error: unknown) {
      const id = active.kind === "cli" ? active.id : "";
      if (id) {
        setRowErrors((errors) => ({
          ...errors,
          [id]: saveErrorMessage(error, id, t),
        }));
      }
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <SettingSection
      title={t("Your own AI subscriptions")}
      description={t(
        "These tools were found on this computer. Each one keeps its own account and provider setup; no API key is entered here.",
      )}
    >
      {load.status === "loading" ? (
        <div
          role="status"
          aria-label={t("Loading your installed AI tools.")}
          className="grid gap-3 py-5"
        >
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : null}

      {load.status === "error" ? (
        <InlineAlert
          tone="danger"
          className="my-5"
          title={t(
            "We couldn't read the AI tools installed on this computer.",
          )}
          action={
            <Button size="sm" variant="secondary" onClick={retry}>
              {t("Try again")}
            </Button>
          }
        />
      ) : null}

      {load.status === "ready" && load.backends.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3 py-5">
          <p className="text-size-compact text-muted-foreground">
            {t("No AI tools were detected on this computer.")}
          </p>
          <Button size="sm" variant="secondary" onClick={retry}>
            {t("Try again")}
          </Button>
        </div>
      ) : null}

      {load.status === "ready" && load.backends.length > 0 ? (
        <ul>
          {load.backends.map((backend) => (
            <BackendRow
              key={backend.id}
              backend={backend}
              active={active}
              busy={busyKey === backend.id || busyKey === "provider"}
              error={rowErrors[backend.id] || null}
              onUse={useBackend}
              onUseProvider={useProvider}
              onRetry={retry}
            />
          ))}
        </ul>
      ) : null}
    </SettingSection>
  );
}

/**
 * The field code the save route refused with, turned into a sentence. The
 * server owns the truth (it validated against detection); this only words it.
 */
function saveErrorMessage(
  error: unknown,
  tool: string,
  t: (key: string, values?: Record<string, unknown>) => string,
): string {
  if (error instanceof PlatformApiError) {
    const code = agentFieldErrors(error)["tutor_backend"];
    if (code === "disabled")
      return t("Backends are not enabled on this server yet.");
    if (code === "unknown_backend")
      return t("That tool was not detected. Reopen Settings and try again.");
    if (code === "not_available")
      return t("{{tool}} is not available right now. Reopen Settings and try again.", {
        tool,
      });
    if (code === "policy_pending")
      return t(
        "Automated tutor sessions stay off until OpenAI confirms Sign in with ChatGPT.",
      );
    if (code === "policy_blocked")
      return t("Not supported for automated tutor sessions.");
    if (code === "provider_guard")
      return t("Connect an approved provider in opencode, then reopen Settings.");
    if (code === "sign_in_unknown")
      return t("Couldn't confirm {{tool}}'s sign-in. Try again.", { tool });
    if (code === "model_required")
      return t("Choose a model for {{tool}}.", { tool });
    if (code === "unknown_model")
      return t("That model was not reported by {{tool}}. Reopen Settings and try again.", {
        tool,
      });
    if (code) return t("This choice could not be saved. Try again.");
    if (error.status === 403 || error.code === "forbidden")
      return t("You do not have permission to change this setting.");
    if (error.status === 404 || error.code === "not_found")
      return t("This setting is no longer available. Reload the page.");
  }
  return t("This choice could not be saved. Try again.");
}

function rowState(backend: AgentBackend): RowState {
  if (backend.reason === "error") return "error";
  // The policy is authoritative even when the tool is present: a blocked row
  // never gains a picker just because detection succeeded.
  if (backend.policy === "blocked") return "blocked";
  if (!backend.installed) return "not_installed";
  // opencode can reach Claude and ChatGPT through provider paths whose
  // per-provider guard is not built. The server refuses it (reason
  // provider_guard); an older server without the field keeps the id guard.
  if (backend.id === "opencode" && !backend.selectable) return "provider_guard";
  // false means the tool's own status command says signed out, and null means
  // it has no readable answer; neither offers a picker. The server agrees: a
  // selectable row always carries a confirmed sign-in.
  if (backend.signed_in === false) return "signed_out";
  if (backend.signed_in === null && !backend.selectable) return "sign_in_unknown";
  // The server's save-side verdict wins: a selectable row is one the tutor may
  // run on, whatever else detection hedged about.
  if (backend.selectable) {
    return backend.models.length > 0 ? "ready" : "selectable_default";
  }
  if (backend.policy === "pending") return "pending";
  if (backend.models.length > 0) return "ready";
  if (backend.reason === "models_require_acp") return "models_require_acp";
  if (backend.available) return "no_models";
  return "unavailable";
}

const BACKEND_GLYPHS: Record<string, ComponentType<{ size?: number }>> = {
  claude: ClaudeGlyph,
  codex: CodexGlyph,
  antigravity: GeminiGlyph,
  opencode: OpencodeGlyph,
};

function BackendRow({
  backend,
  active,
  busy,
  error,
  onUse,
  onUseProvider,
  onRetry,
}: {
  backend: AgentBackend;
  active: TutorBackend;
  busy: boolean;
  error: string | null;
  onUse: (backend: AgentBackend, model: string | null) => void;
  onUseProvider: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const state = rowState(backend);
  const Glyph = BACKEND_GLYPHS[backend.id] ?? Bot;
  const activeForTool = active.kind === "cli" && active.id === backend.id;
  const activeModel = activeForTool && active.kind === "cli" ? active.model : null;
  const selectable = state === "ready" || state === "selectable_default";

  const status = {
    blocked: {
      label: t("Policy blocked"),
      tone: "text-muted-foreground",
      dot: "bg-border",
    },
    provider_guard: {
      label: t("Check providers"),
      tone: "text-warning",
      dot: "bg-warning",
    },
    sign_in_unknown: {
      label: t("Sign-in unknown"),
      tone: "text-warning",
      dot: "bg-warning",
    },
    pending: {
      label: t("Waiting on OpenAI"),
      tone: "text-warning",
      dot: "bg-warning",
    },
    not_installed: {
      label: t("Not installed on this computer"),
      tone: "text-muted-foreground",
      dot: "bg-border",
    },
    signed_out: {
      label: t("Signed out"),
      tone: "text-warning",
      dot: "bg-warning",
    },
    models_require_acp: {
      label: t("Connect over ACP"),
      tone: "text-warning",
      dot: "bg-warning",
    },
    ready: {
      label: t("Detected — uses your own account"),
      tone: "text-success",
      dot: "bg-success",
    },
    selectable_default: {
      label: t("Detected — uses your own account"),
      tone: "text-success",
      dot: "bg-success",
    },
    unavailable: {
      label: t("Unavailable right now"),
      tone: "text-muted-foreground",
      dot: "bg-border",
    },
    no_models: {
      label: t("No models reported"),
      tone: "text-muted-foreground",
      dot: "bg-border",
    },
    error: {
      label: t("Couldn't read this tool"),
      tone: "text-destructive",
      dot: "bg-destructive",
    },
  }[state];

  const detail = {
    blocked: t("Not supported for automated tutor sessions."),
    provider_guard: t(
      "Connect an approved provider in opencode, then reopen Settings.",
    ),
    sign_in_unknown: t(
      "Couldn't confirm {{tool}}'s sign-in. Try again.",
      { tool: backend.label },
    ),
    pending: t(
      "Automated tutor sessions stay off until OpenAI confirms Sign in with ChatGPT.",
    ),
    not_installed: t(
      "Install {{tool}} from its official installer, then reopen Settings.",
      { tool: backend.label },
    ),
    signed_out: t(
      "Sign in to {{tool}} on this computer, then reopen Settings.",
      { tool: backend.label },
    ),
    models_require_acp: t(
      "{{tool}} reports its models only when it is connected over ACP.",
      { tool: backend.label },
    ),
    ready: t("Native models reported by {{tool}}.", { tool: backend.label }),
    selectable_default: t(
      "The tutor runs on {{tool}} with the model set in the app.",
      { tool: backend.label },
    ),
    unavailable: t("This backend is not available right now."),
    no_models: t("This backend reported no models."),
    error: t(
      "Check that {{tool}} is working on this computer, then try again.",
      { tool: backend.label },
    ),
  }[state];

  return (
    <li
      data-backend={backend.id}
      aria-busy={busy || undefined}
      className="border-t border-border/50 py-5 first:border-t-0"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex size-avatar-md shrink-0 items-center justify-center rounded-control bg-surface-muted"
        >
          <Glyph size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-size-sm font-label text-foreground">
              {backend.label}
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 text-size-caption",
                status.tone,
              )}
            >
              <span aria-hidden className={cn("size-2 rounded-full", status.dot)} />
              {status.label}
            </span>
            {activeForTool ? (
              <span className="inline-flex items-center gap-1.5 rounded-control bg-surface-muted px-1.5 py-0.5 text-size-caption text-foreground">
                {t("Used by your tutor")}
              </span>
            ) : null}
            {backend.version ? (
              <span className="text-size-caption text-muted-foreground">
                {t("Version {{version}}", { version: backend.version })}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-size-compact leading-relaxed text-muted-foreground">
            {detail}
          </p>

          {backend.policy === "conditions" &&
          backend.id === "claude" &&
          backend.installed ? (
            <p className="mt-1 text-size-compact text-muted-foreground">
              {t("Runs on your own install and sign-in.")}
            </p>
          ) : null}

          {backend.mode_policies.acp === "blocked" ? (
            <p className="mt-1 text-size-compact text-muted-foreground">
              {t("CLI mode only — ACP needs a human.")}
            </p>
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
              className="mt-3 w-full sm:max-w-xs"
            />
          ) : null}

          {state === "pending" && backend.models.length > 0 ? (
            <PreviewPicker
              backend={backend}
              options={backend.models.map((model) => ({
                value: model.id,
                label: model.label,
              }))}
            />
          ) : null}

          {state === "pending" && backend.models.length === 0 ? (
            <NativeSelect
              aria-label={t("Model for {{tool}}", { tool: backend.label })}
              value=""
              options={[{ value: "", label: t("Waiting on OpenAI") }]}
              onChange={() => undefined}
              disabled
              className="mt-3 w-full sm:max-w-xs"
            />
          ) : null}

          {state === "sign_in_unknown" ? (
            <Button
              size="sm"
              variant="secondary"
              className="mt-3"
              onClick={onRetry}
            >
              {t("Try again")}
            </Button>
          ) : null}

          {state === "error" ? (
            <InlineAlert
              tone="danger"
              appearance="plain"
              className="mt-2"
              action={
                <Button size="sm" variant="secondary" onClick={onRetry}>
                  {t("Try again")}
                </Button>
              }
            >
              {t("Couldn't read {{tool}}.", { tool: backend.label })}
            </InlineAlert>
          ) : null}

          {error ? (
            <InlineAlert tone="danger" appearance="plain" className="mt-2">
              {error}
            </InlineAlert>
          ) : null}
        </div>
      </div>
    </li>
  );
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
    <div className="mt-3">
      <NativeSelect
        aria-label={t("Model for {{tool}}", { tool: backend.label })}
        value={chosen}
        options={options}
        onChange={(value) => setDraft(value)}
        disabled={busy}
        className="w-full sm:max-w-xs"
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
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

function PreviewPicker({
  backend,
  options,
}: {
  backend: AgentBackend;
  options: { value: string; label: string }[];
}) {
  const { t } = useTranslation();
  return (
    <div className="mt-3">
      <NativeSelect
        aria-label={t("Model for {{tool}}", { tool: backend.label })}
        value={backend.models[0]?.id ?? ""}
        options={options}
        onChange={() => undefined}
        disabled
        className="w-full sm:max-w-xs"
      />
      <p className="mt-1 text-size-caption text-muted-foreground">
        {t("Preview — this choice is not saved yet.")}
      </p>
    </div>
  );
}
