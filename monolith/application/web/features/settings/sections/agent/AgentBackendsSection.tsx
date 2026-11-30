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
 * one tool with the models that tool reported, never a provider or key form:
 * they use the account the user already signed in to.
 *
 * The page mounts this only when `NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS` is on,
 * and a 404 from the route (its own flag off) renders nothing.
 */
export default function AgentBackendsSection() {
  const { t } = useTranslation();
  const api = useMemo(() => createAgentSettingsApi(), []);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<Record<string, string>>({});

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
        "These tools were found on this computer. They use the account you already signed in to, so there is no API key to paste.",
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
              selectedId={selected[backend.id]}
              onSelect={(modelId) =>
                setSelected((current) => ({
                  ...current,
                  [backend.id]: modelId,
                }))
              }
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
  if (!backend.signed_in) return "signed_out";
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
  selectedId,
  onSelect,
  onRetry,
}: {
  backend: AgentBackend;
  selectedId: string | undefined;
  onSelect: (modelId: string) => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const state = rowState(backend);
  const Glyph = BACKEND_GLYPHS[backend.id] ?? Bot;
  const chosen =
    selectedId && backend.models.some((model) => model.id === selectedId)
      ? selectedId
      : (backend.models[0]?.id ?? "");

  const status = {
    blocked: {
      label: t("Policy blocked"),
      tone: "text-muted-foreground",
      dot: "bg-border",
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
      label: t("Ready to use"),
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
    ready: t("Choose the model this tool should use."),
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

          {backend.policy === "conditions" &&
          backend.id === "opencode" &&
          backend.installed ? (
            <p className="mt-1 text-size-compact text-muted-foreground">
              {t(
                "Uses the providers configured in opencode. Only use providers whose terms allow automated tutor sessions.",
              )}
            </p>
          ) : null}

          {state === "signed_out" ? (
            <NativeSelect
              aria-label={t("Model for {{tool}}", { tool: backend.label })}
              value=""
              options={[{ value: "", label: t("Sign in to choose a model.") }]}
              onChange={() => undefined}
              disabled
              className="mt-3 w-full sm:max-w-xs"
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

          {state === "pending" ? (
            <NativeSelect
              aria-label={t("Model for {{tool}}", { tool: backend.label })}
              value={backend.models.length > 0 ? chosen : ""}
              options={
                backend.models.length > 0
                  ? backend.models.map((model) => ({
                      value: model.id,
                      label: model.label,
                    }))
                  : [{ value: "", label: t("Waiting on OpenAI") }]
              }
              onChange={() => undefined}
              disabled
              className="mt-3 w-full sm:max-w-xs"
            />
          ) : null}

          {state === "ready" ? (
            <NativeSelect
              aria-label={t("Model for {{tool}}", { tool: backend.label })}
              value={chosen}
              options={backend.models.map((model) => ({
                value: model.id,
                label: model.label,
              }))}
              onChange={onSelect}
              className="mt-3 w-full sm:max-w-xs"
            />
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
