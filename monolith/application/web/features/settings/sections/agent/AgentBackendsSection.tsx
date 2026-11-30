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
import { createAgentSettingsApi } from "@/lib/agent-settings";
import type { AgentBackend } from "@/lib/agent-backends";

type Load =
  | { status: "loading" }
  | { status: "absent" }
  | { status: "error" }
  | { status: "ready"; backends: AgentBackend[] };

type RowState =
  | "blocked"
  | "provider_guard"
  | "sign_in_unknown"
  | "pending"
  | "not_installed"
  | "signed_out"
  | "models_require_acp"
  | "ready"
  | "unavailable"
  | "no_models"
  | "error";

/**
 * The own-account backends the product detected on this computer. Each row is
 * one tool with the models that tool reported, never a provider or key form.
 *
 * The page mounts this only when `NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS` is on,
 * and a 404 from the route (its own flag off) renders nothing. There is no save
 * route yet, so every model list is a disabled preview.
 */
export default function AgentBackendsSection() {
  const { t } = useTranslation();
  const api = useMemo(() => createAgentSettingsApi(), []);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    api
      .loadBackends(controller.signal)
      .then((backends) => {
        if (active) setLoad({ status: "ready", backends });
      })
      .catch((error: unknown) => {
        if (!active) return;
        // The web flag can be on while the server's is still off.
        if (error instanceof PlatformApiError && error.status === 404) {
          setLoad({ status: "absent" });
          return;
        }
        setLoad({ status: "error" });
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
              onRetry={retry}
            />
          ))}
        </ul>
      ) : null}
    </SettingSection>
  );
}

function rowState(backend: AgentBackend): RowState {
  if (backend.reason === "error") return "error";
  // The policy is authoritative even when the tool is present: a blocked row
  // never gains a picker just because detection succeeded.
  if (backend.policy === "blocked") return "blocked";
  if (!backend.installed) return "not_installed";
  // opencode can reach Claude and ChatGPT through provider paths the terms
  // review has not cleared. Until the server sends an allowed flag, the row is
  // a guard, not a picker.
  if (backend.id === "opencode") return "provider_guard";
  // null means the tool has no status command or its answer was unreadable.
  // It is not "signed out", and the server's available:true still stands.
  if (backend.signed_in === false) return "signed_out";
  if (backend.signed_in === null) return "sign_in_unknown";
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
  onRetry,
}: {
  backend: AgentBackend;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const state = rowState(backend);
  const Glyph = BACKEND_GLYPHS[backend.id] ?? Bot;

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

          {state === "ready" ? (
            <PreviewPicker
              backend={backend}
              options={backend.models.map((model) => ({
                value: model.id,
                label: model.label,
              }))}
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
        </div>
      </div>
    </li>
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
