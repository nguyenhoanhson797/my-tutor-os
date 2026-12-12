"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, InlineAlert, Skeleton } from "@/shared/ui";
import { SettingsPageHeader, SettingSection } from "@/features/settings/components/shared";
import {
  agentErrorMessage,
  createAgentSettingsApi,
  type AgentSettings,
  type AgentSettingsApi,
  type SaveLimitsInput,
  type SaveSettingsInput,
} from "@/lib/agent-settings";
import { RunLimitEditor, RunLimitReadView, hasRunLimitFields } from "./runLimitFields";
import {
  CeilingCard,
  MemberRow,
  SpendEditor,
  SpendReadView,
  layerSignature,
  layerSourceLabel,
  memberDefaultSourceLabel,
  selfSourceLabel,
  workspaceSourceLabel,
  type DailyTasksState,
} from "./spendFields";

/**
 * Usage & limits: what the tutor may spend, in three scopes.
 *
 * My limits (the signed-in member), Workspace limits (owner/admin, bounded by
 * the operator ceiling) and Member limits (a default plus per-member
 * overrides). Every field states its source, because "where does this number
 * come from" is the question the page answers. Reads and writes go through
 * `GET /agent/settings` (`limits.spend`) and `PATCH /agent/settings/limits`;
 * a server that does not answer with `limits.spend` gets an honest
 * "not available yet" state rather than an empty form.
 */

interface UsageLimitsSectionProps {
  api?: AgentSettingsApi;
}

export default function UsageLimitsSettingsSection({ api: injected }: UsageLimitsSectionProps) {
  const { t } = useTranslation();
  const api = useMemo(() => injected ?? createAgentSettingsApi(), [injected]);
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setLoadError(null);
      try {
        const next = await api.load(signal);
        if (!signal?.aborted) setSettings(next);
      } catch (failure) {
        if (!signal?.aborted) setLoadError(agentErrorMessage(failure));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the fetch is the external system this page mirrors
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const saveLimits = useCallback(
    async (input: SaveLimitsInput) => {
      const next = await api.saveLimits(input);
      setSettings(next);
    },
    [api],
  );

  /** Run limits write through `PUT /agent/settings`, as the #89 card did. */
  const saveSettings = useCallback(
    async (input: SaveSettingsInput) => {
      const next = await api.saveSettings(input);
      setSettings(next);
      return next;
    },
    [api],
  );

  if (loading) {
    return (
      <div aria-busy="true" className="grid gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (loadError || !settings) {
    return (
      <div className="grid gap-4">
        <SettingsPageHeader title={t("Usage & limits")} />
        <InlineAlert
          tone="danger"
          title={t("Could not load usage limits")}
          action={
            <Button size="sm" variant="secondary" onClick={() => void load()}>
              {t("Try again")}
            </Button>
          }
        >
          {loadError ?? t("The server returned no settings.")}
        </InlineAlert>
      </div>
    );
  }

  // A server from before the limits API answers without `limits.spend`: the
  // honest state is "not here yet", not an empty form that saves nowhere.
  const spend = settings.limits.spend ?? null;
  if (!spend) {
    return (
      <div className="grid gap-4">
        <SettingsPageHeader title={t("Usage & limits")} />
        <InlineAlert tone="info" title={t("Usage limits are not available on this server yet.")}>
          {t("This page becomes editable once the server provides the limits API.")}
        </InlineAlert>
      </div>
    );
  }

  const permissions = settings.permissions ?? null;
  const canEditOwn = permissions?.can_edit_own_caps ?? true;
  const canEditWorkspace =
    permissions?.can_edit_workspace_caps ?? permissions?.can_edit_settings ?? false;
  const canEditMembers =
    permissions?.can_edit_member_caps ?? permissions?.can_edit_settings ?? false;

  const run = settings.limits.run ?? null;
  const selfDailyTasks: DailyTasksState | null = run?.daily_tasks
    ? {
        current: run.daily_tasks.user,
        ceiling: run.daily_tasks.ceiling,
        source: run.daily_tasks.source ?? null,
      }
    : null;
  const workspaceDailyTasks: DailyTasksState | null = run?.daily_tasks
    ? {
        current: run.daily_tasks.tenant,
        ceiling: run.daily_tasks.ceiling,
        source: run.daily_tasks.source ?? null,
      }
    : null;

  return (
    <div>
      <SettingsPageHeader
        title={t("Usage & limits")}
        description={t(
          "What the tutor may spend — for you, this workspace, and each member. Caps are counted in UTC.",
        )}
      />

      {/* What a workspace is, in one sentence: the owner's answer for anyone
          landing here from the caps without knowing the term. */}
      <p className="mb-8 text-size-compact text-muted-foreground">
        {t(
          "Your workspace holds your courses, paths, learners and limits. On this computer it is your personal workspace, created for you; signing in later lets you share it or join another.",
        )}
      </p>

      {spend.enforced === false ? (
        <InlineAlert tone="warning" className="mb-8">
          {t(
            "Saved caps are stored but not applied to turns yet; the operator ceiling is what binds today.",
          )}
        </InlineAlert>
      ) : null}

      <SettingSection
        title={t("My limits")}
        description={t(
          "Your own caps for what the tutor spends for you. Leave a field empty to inherit; zero is not allowed.",
        )}
      >
        <div className="py-5">
          {canEditOwn ? (
            <SpendEditor
              key={`self-${layerSignature(spend.self ?? null, selfDailyTasks)}`}
              idPrefix="limits-self"
              scope="self"
              layer={spend.self ?? null}
              ceiling={spend.ceiling ?? null}
              sourceLabel={(field) => selfSourceLabel(spend, field, t)}
              dailyTasks={selfDailyTasks}
              dailyTasksHint={layerSourceLabel(selfDailyTasks?.source, t)}
              onSave={saveLimits}
            />
          ) : (
            <SpendReadView spend={spend} dailyTasks={selfDailyTasks} />
          )}
        </div>
      </SettingSection>

      {canEditWorkspace ? (
        <SettingSection
          title={t("Workspace limits")}
          description={t(
            "Caps for everyone in this workspace. Leave a field empty to inherit; zero is not allowed.",
          )}
        >
          <div className="grid gap-6 py-5">
            <SpendEditor
              key={`workspace-${layerSignature(spend.workspace ?? null, workspaceDailyTasks)}`}
              idPrefix="limits-workspace"
              scope="workspace"
              layer={spend.workspace ?? null}
              ceiling={spend.ceiling ?? null}
              sourceLabel={(field) => workspaceSourceLabel(spend, field, t)}
              dailyTasks={workspaceDailyTasks}
              dailyTasksHint={layerSourceLabel(workspaceDailyTasks?.source, t)}
              onSave={saveLimits}
            />
            <CeilingCard ceiling={spend.ceiling ?? null} />
          </div>
        </SettingSection>
      ) : null}

      {run && hasRunLimitFields(run) ? (
        <SettingSection
          title={t("Run limits")}
          description={t(
            "What one run may spend and how much it may read. Empty fields inherit the workspace or deployment default.",
          )}
        >
          <div className="grid gap-6 py-5">
            <div>
              <h3 className="mb-1 font-label text-size-compact text-foreground">
                {t("Your run limits")}
              </h3>
              {canEditOwn ? (
                <RunLimitEditor
                  run={run}
                  scope="user"
                  idPrefix="run-limits-self"
                  onSave={saveSettings}
                />
              ) : (
                <RunLimitReadView run={run} />
              )}
            </div>
            {canEditWorkspace ? (
              <div>
                <h3 className="mb-1 font-label text-size-compact text-foreground">
                  {t("Workspace run limits")}
                </h3>
                <RunLimitEditor
                  run={run}
                  scope="tenant"
                  idPrefix="run-limits-workspace"
                  onSave={saveSettings}
                />
              </div>
            ) : null}
          </div>
        </SettingSection>
      ) : null}

      {canEditMembers ? (
        <SettingSection
          title={t("Member limits")}
          description={t(
            "The default cap for every member, and an override for a single member.",
          )}
        >
          <div className="grid gap-6 py-5">
            <div>
              <h3 className="mb-1 font-label text-size-compact text-foreground">
                {t("Default for members")}
              </h3>
              <SpendEditor
                key={`member-default-${layerSignature(spend.member_default ?? null, null)}`}
                idPrefix="limits-member-default"
                scope="member"
                layer={spend.member_default ?? null}
                ceiling={spend.ceiling ?? null}
                sourceLabel={(field) => memberDefaultSourceLabel(spend, field, t)}
                onSave={saveLimits}
              />
            </div>
            <div>
              <h3 className="mb-1 font-label text-size-compact text-foreground">{t("Members")}</h3>
              {spend.members.length ? (
                <div>
                  {spend.members.map((member) => (
                    <MemberRow
                      key={`${member.user_id}-${JSON.stringify(member.override ?? null)}`}
                      member={member}
                      onSave={saveLimits}
                    />
                  ))}
                </div>
              ) : (
                <p className="text-size-compact text-muted-foreground">
                  {t("No other members yet.")}
                </p>
              )}
            </div>
          </div>
        </SettingSection>
      ) : null}
    </div>
  );
}
