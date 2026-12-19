"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bot } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Callout, InlineAlert, Skeleton } from "@/shared/ui";
import { SettingSection } from "@/features/settings/components/shared";
import {
  createAgentSettingsApi,
  type AgentSettingsApi,
  type ProviderProfile,
} from "@/lib/agent-settings";
import {
  agentModesErrorKind,
  createAgentModesApi,
  type AgentBinding,
  type AgentCard,
  type AgentModeCard,
  type AgentModesApi,
} from "@/lib/agent-modes";
import { AgentsList } from "../agents/AgentsList";
import { DefaultBindingCard } from "./DefaultBindingCard";
import { ModeCards } from "./ModeCards";

type Block<T> =
  | { status: "loading" }
  | { status: "flag_off" }
  | { status: "error" }
  | { status: "ready"; value: T };

/**
 * Modes and sub-agents: which model each of the tutor's three modes runs on,
 * the default binding they fall back to, and the agent list.
 *
 * Every block loads on its own and every block can be retried on its own: one
 * failed read must not take the others (or the provider library below) down
 * with it. The whole surface is one deployment flag on the server — when both
 * `GET /agent/modes` and `GET /agent/agents` answer 404 the section draws a
 * single callout saying so, and no controls at all, because there is nothing
 * behind them to be honest about. One 200 with one 404/500 is a half-configured
 * deployment: the callout stays and a warning names what is left out.
 */
export function AgentModesSection({
  api: injected,
  providersApi: injectedProviders,
  canEdit = true,
}: {
  /** The modes client; tests pass a deterministic one. */
  api?: AgentModesApi;
  /** The provider-profile client (`GET /agent/providers` is ungated). */
  providersApi?: AgentSettingsApi;
  canEdit?: boolean;
}) {
  const { t } = useTranslation();
  const api = useMemo(() => injected ?? createAgentModesApi(), [injected]);
  const providersApi = useMemo(
    () => injectedProviders ?? createAgentSettingsApi(),
    [injectedProviders],
  );

  const [modes, setModes] = useState<Block<AgentModeCard[]>>({ status: "loading" });
  const [binding, setBinding] = useState<Block<AgentBinding>>({ status: "loading" });
  const [agents, setAgents] = useState<Block<AgentCard[]>>({ status: "loading" });
  const [profiles, setProfiles] = useState<ProviderProfile[]>([]);

  const loadModes = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setModes({ status: "ready", value: await api.loadModes(signal) });
      } catch (failure) {
        if (signal?.aborted) return;
        setModes(
          agentModesErrorKind(failure) === "flag_off"
            ? { status: "flag_off" }
            : { status: "error" },
        );
      }
    },
    [api],
  );

  const loadDefault = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setBinding({ status: "ready", value: await api.loadDefault(signal) });
      } catch (failure) {
        if (signal?.aborted) return;
        setBinding(
          agentModesErrorKind(failure) === "flag_off"
            ? { status: "flag_off" }
            : { status: "error" },
        );
      }
    },
    [api],
  );

  const loadAgents = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setAgents({ status: "ready", value: await api.loadAgents(signal) });
      } catch (failure) {
        if (signal?.aborted) return;
        setAgents(
          agentModesErrorKind(failure) === "flag_off"
            ? { status: "flag_off" }
            : { status: "error" },
        );
      }
    },
    [api],
  );

  // The provider profiles feed every picker. The route is not behind this flag,
  // so a failure here leaves the pickers empty rather than sinking the section;
  // a 404 is simply "no profiles on this server".
  const loadProfiles = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setProfiles(await providersApi.loadProviders(signal));
      } catch {
        if (!signal?.aborted) setProfiles([]);
      }
    },
    [providersApi],
  );

  // One entry point for the first read and for "Check again". It lives outside
  // the effect so the effect body stays a subscription to the loaders rather
  // than a setState call site.
  const reloadAll = useCallback(
    (signal?: AbortSignal) => {
      setModes({ status: "loading" });
      setBinding({ status: "loading" });
      setAgents({ status: "loading" });
      void Promise.allSettled([
        loadModes(signal),
        loadDefault(signal),
        loadAgents(signal),
        loadProfiles(signal),
      ]);
    },
    [loadModes, loadDefault, loadAgents, loadProfiles],
  );

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the four reads are the external system this section mirrors
    reloadAll(controller.signal);
    return () => controller.abort();
  }, [reloadAll]);


  // A retry is a click, so it may show the skeleton again before it reads; the
  // loaders themselves do not touch state until their answer arrives.
  const retryModes = () => {
    setModes({ status: "loading" });
    void loadModes();
  };
  const retryDefault = () => {
    setBinding({ status: "loading" });
    void loadDefault();
  };
  const retryAgents = () => {
    setAgents({ status: "loading" });
    void loadAgents();
  };

  const modesOff = modes.status === "flag_off";
  const agentsOff = agents.status === "flag_off";
  const defaultOff = binding.status === "flag_off";

  const retryAll = () => reloadAll();

  // The two routes that carry the surface both answer 404 only when the
  // deployment flag is off; that is the one state that gets the callout and no
  // controls at all, because there is nothing behind them.
  if (modesOff && agentsOff) {
    return (
      <SettingSection
        title={t("Modes and sub-agents")}
        description={t("Which model each mode runs on, and the sub-agents allowed to run.")}
      >
        <div className="py-5">
          <FlagOffCallout onRetry={retryAll} />
        </div>
      </SettingSection>
    );
  }

  const halfConfigured = modesOff || agentsOff || defaultOff;

  return (
    <SettingSection
      title={t("Modes and sub-agents")}
      description={t("Which model each mode runs on, and the sub-agents allowed to run.")}
    >
      <div className="grid gap-6 py-5">
        {/* One route answering while another is off is a half-configured
            deployment: the same callout says what is missing, and a warning
            adds that the rest is left out rather than broken. */}
        {halfConfigured ? (
          <>
            <FlagOffCallout onRetry={retryAll} />
            <InlineAlert tone="warning">
              {t(
                "Part of this section is not available on this deployment yet, so it is left out.",
              )}
            </InlineAlert>
          </>
        ) : null}

        {modesOff ? null : (
          <BlockFrame
            title={t("Modes")}
            block={modes}
            onRetry={() => void loadModes()}
            skeletonRows={3}
          >
            {(value) => (
              <ModeCards
                api={api}
                modes={value}
                profiles={profiles}
                canEdit={canEdit}
                onSaved={() => {
                  void loadModes();
                  void loadDefault();
                }}
              />
            )}
          </BlockFrame>
        )}

        {defaultOff ? null : (
          <BlockFrame
            title={t("Default model")}
            block={binding}
            onRetry={() => void loadDefault()}
            skeletonRows={1}
          >
            {(value) => (
              <DefaultBindingCard
                api={api}
                binding={value}
                profiles={profiles}
                canEdit={canEdit}
                onSaved={() => {
                  void loadDefault();
                  void loadModes();
                }}
              />
            )}
          </BlockFrame>
        )}

        {agentsOff ? null : (
          <BlockFrame
            title={t("Agents")}
            block={agents}
            onRetry={() => void loadAgents()}
            skeletonRows={2}
          >
            {(value) => (
              <AgentsList
                api={api}
                agents={value}
                profiles={profiles}
                canEdit={canEdit}
                onSaved={() => void loadAgents()}
              />
            )}
          </BlockFrame>
        )}
      </div>
    </SettingSection>
  );
}

function FlagOffCallout({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <Callout
      tone="info"
      icon={<Bot aria-hidden className="h-4 w-4" />}
      title={t("Modes and sub-agents are not available on this deployment yet.")}
      data-testid="agent-modes-flag-off"
    >
      {t(
        "An administrator has not turned them on. Your provider, model and key below keep working exactly as they do today.",
      )}
      <div className="mt-3">
        <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
          {t("Check again")}
        </Button>
      </div>
    </Callout>
  );
}

function BlockFrame<T>({
  title,
  block,
  onRetry,
  skeletonRows,
  children,
}: {
  title: string;
  block: Block<T>;
  onRetry: () => void;
  skeletonRows: number;
  children: (value: T) => React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-3">
      <h3 className="text-size-compact font-strong tracking-tight text-foreground">{title}</h3>
      {block.status === "loading" ? (
        <div aria-busy="true" className="grid gap-3">
          {Array.from({ length: skeletonRows }, (_, index) => (
            <Skeleton key={index} className="h-24 w-full" />
          ))}
        </div>
      ) : block.status === "flag_off" ? null : block.status === "error" ? (
        <InlineAlert
          tone="warning"
          title={t("Could not load {{name}}", { name: title })}
          action={
            <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
              {t("Try again")}
            </Button>
          }
        >
          {t("The server returned no answer. Try again in a moment.")}
        </InlineAlert>
      ) : (
        children(block.value)
      )}
    </div>
  );
}

export default AgentModesSection;
