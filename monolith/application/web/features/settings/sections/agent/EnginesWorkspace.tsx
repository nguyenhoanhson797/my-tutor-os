"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";

import { PlatformApiError } from "@/shared/api/platform";
import { Button, InlineAlert, Skeleton } from "@/shared/ui";
import {
  AGENT_PROVIDERS,
  agentErrorMessage,
  createAgentSettingsApi,
  type AgentSettings,
  type AgentSettingsApi,
  type BackendPrefs,
  type ProviderProfile,
  type ProviderProfileInput,
  type ProviderProfileModelInput,
  type TutorBackend,
} from "@/lib/agent-settings";
import type { AgentBackend } from "@/lib/agent-backends";
import { workspaceCardClass } from "@/features/settings/components/WorkspaceShell";
import { Toggle } from "@/features/settings/components/Toggle";
import { saveErrorMessage } from "./backendStatus";
import EngineDetail from "./EngineDetail";
import ProviderCreateCard from "./ProviderCreateCard";
import ProviderProfileDetail from "./ProviderProfileDetail";
import { EngineRailRow, ProfileRailRow, PROFILE_PREFIX } from "./RailCards";

const PROVIDER_ENGINE_ID = "provider";

type Load =
  | { status: "loading" }
  | { status: "error" }
  | {
      status: "ready";
      backends: AgentBackend[];
      prefs: Record<string, BackendPrefs>;
      /** False when the deployment has the own-account backend surface off. */
      enginesAvailable: boolean;
      profiles: ProviderProfile[];
      profilesError: boolean;
    };

/**
 * The AI & Models master–detail. The tutor's current choice is the strip above
 * everything; "Your providers" lists the owner's saved providers (the list is
 * for choosing, the editor opens beside it); "Built-in" lists the detected CLI
 * tools, each with its own enable switch. The platform API provider has no rail
 * row: its editor is the detail pane's default, and the endpoint line's
 * "View config" opens it again. Under the xl breakpoint the list and the detail
 * are two screens with a Back control.
 *
 * Detection and prefs come from `/agent/backends` and `/agent/backends/prefs`.
 * A 404 from the backends route (its flag off) hides the built-in CLI tools only.
 * The tutor choice saves here and lands on the page through `onSettingsSaved`.
 */
export default function EnginesWorkspace({
  settings,
  canEdit,
  providerDetail,
  onSettingsSaved,
  api: injectedApi,
}: {
  settings: AgentSettings | null;
  canEdit: boolean;
  /** The API provider engine's editor, owned by the page (provider, model, key). */
  providerDetail: ReactNode;
  /** Applies a whole settings payload the workspace fetched (a tutor choice save). */
  onSettingsSaved: (settings: AgentSettings) => void;
  /** The page passes its API client so tests can supply a deterministic one. */
  api?: AgentSettingsApi;
}) {
  const { t } = useTranslation();
  const api = useMemo(() => injectedApi ?? createAgentSettingsApi(), [injectedApi]);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string>(PROVIDER_ENGINE_ID);
  // Under xl the list and the detail are separate screens: `screen` says which one shows.
  const [screen, setScreen] = useState<"list" | "detail">("list");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [nameBusy, setNameBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    // The choice lives in the agent settings; the rows come from detection and
    // the owner's personal provider profiles. The profiles route is independent
    // of the own-account surface: a deployment with that surface off still has
    // profiles, and a 404 from it reads as "no profiles on this server".
    Promise.allSettled([
      api.loadBackends(controller.signal),
      api.loadBackendPrefs(controller.signal),
      api.loadProviders(controller.signal),
    ]).then(([backendsResult, prefsResult, profilesResult]) => {
      if (!active) return;
      const profiles =
        profilesResult.status === "fulfilled" ? profilesResult.value : [];
      const profilesError =
        profilesResult.status === "rejected" &&
        !(
          profilesResult.reason instanceof PlatformApiError &&
          profilesResult.reason.status === 404
        );
      if (
        backendsResult.status === "rejected" &&
        backendsResult.reason instanceof PlatformApiError &&
        backendsResult.reason.status === 404
      ) {
        // The own-account surface is off: the API provider editor and the
        // profiles still work, only the detected engines are absent.
        setLoad({
          status: "ready",
          backends: [],
          prefs: {},
          enginesAvailable: false,
          profiles,
          profilesError,
        });
        return;
      }
      if (backendsResult.status === "rejected") {
        setLoad({ status: "error" });
        return;
      }
      if (prefsResult.status === "rejected") {
        if (
          prefsResult.reason instanceof PlatformApiError &&
          prefsResult.reason.status === 404
        ) {
          // An older server without the prefs route still shows the rows: every
          // engine reads as enabled and unnamed, which is the truth there.
          setLoad({
            status: "ready",
            backends: backendsResult.value,
            prefs: {},
            enginesAvailable: true,
            profiles,
            profilesError,
          });
          return;
        }
        setLoad({ status: "error" });
        return;
      }
      setLoad({
        status: "ready",
        backends: backendsResult.value,
        // The API provider's prefs ride in the same map: it has no rail row of
        // its own any more, and the editor's availability switch reads this id.
        prefs: {
          ...prefsResult.value.prefs,
          [PROVIDER_ENGINE_ID]: prefsResult.value.provider_prefs,
        },
        enginesAvailable: true,
        profiles,
        profilesError,
      });
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [api, attempt]);

  const retry = () => {
    setLoad({ status: "loading" });
    setAttempt((value) => value + 1);
  };

  const active: TutorBackend = settings?.tutor_backend ?? { kind: "provider" };
  const activeProfileId = active.kind === "provider" ? (active.profile_id ?? null) : null;

  const openDetail = (id: string) => {
    setSelected(id);
    setScreen("detail");
  };

  const applyPrefs = (current: Load, engineId: string, prefs: BackendPrefs): Load => {
    if (current.status !== "ready") return current;
    return { ...current, prefs: { ...current.prefs, [engineId]: prefs } };
  };

  const toggleEngine = async (engineId: string, enabled: boolean) => {
    setToggleBusy(true);
    setToggleError(null);
    try {
      const result = await api.saveBackendPrefs(engineId, { enabled });
      setLoad((current) => applyPrefs(current, engineId, result.prefs));
      if (result.tutor_backend) {
        // Disabling the engine the tutor uses resets the choice server-side;
        // the page learns it here, so its chips re-render with the answer.
        onSettingsSaved({ ...(settings as AgentSettings), tutor_backend: result.tutor_backend });
      }
    } catch (error) {
      setToggleError(savePrefsErrorMessage(error, t));
    } finally {
      setToggleBusy(false);
    }
  };

  const toggleProfile = async (profileId: string, enabled: boolean) => {
    setToggleBusy(true);
    setToggleError(null);
    try {
      const updated = await api.updateProvider(profileId, { enabled });
      replaceProfile(updated);
    } catch (error) {
      setToggleError(savePrefsErrorMessage(error, t));
    } finally {
      setToggleBusy(false);
    }
  };

  const saveName = async (engineId: string, displayName: string | null) => {
    setNameBusy(true);
    setNameError(null);
    try {
      const result = await api.saveBackendPrefs(engineId, { display_name: displayName });
      setLoad((current) => applyPrefs(current, engineId, result.prefs));
    } catch (error) {
      if (error instanceof PlatformApiError && error.status === 400) {
        const fields =
          (error.details as { fields?: Record<string, string> } | undefined)?.fields ?? {};
        setNameError(
          fields["display_name"] === "too_long"
            ? t("The display name is too long. Keep it under 80 characters.")
            : agentErrorMessage(error),
        );
      } else {
        setNameError(agentErrorMessage(error));
      }
    } finally {
      setNameBusy(false);
    }
  };

  const chooseBackend = async (backend: AgentBackend, model: string | null) => {
    setBusyKey(backend.id);
    setRowErrors((errors) => ({ ...errors, [backend.id]: "" }));
    try {
      const updated = await api.saveSettings({
        tutor_backend: { kind: "cli", id: backend.id, model },
      });
      onSettingsSaved(updated);
    } catch (error: unknown) {
      setRowErrors((errors) => ({
        ...errors,
        [backend.id]: saveErrorMessage(error, backend.label, t),
      }));
    } finally {
      setBusyKey(null);
    }
  };

  const chooseApiProvider = async () => {
    setBusyKey("provider");
    try {
      const updated = await api.saveSettings({ tutor_backend: { kind: "provider" } });
      onSettingsSaved(updated);
      // The rail no longer carries the API provider: opening its editor here
      // keeps the switch and the place that edits it in one gesture.
      openDetail(PROVIDER_ENGINE_ID);
    } catch (error: unknown) {
      // The engine pane prints this on its own row; the profile pane catches
      // the rethrow and shows it in place.
      const id = active.kind === "cli" ? active.id : "";
      if (id) {
        setRowErrors((errors) => ({
          ...errors,
          [id]: saveErrorMessage(error, id, t),
        }));
      }
      throw error;
    } finally {
      setBusyKey(null);
    }
  };

  const chooseProvider = async () => {
    setRowErrors({});
    try {
      await chooseApiProvider();
    } catch (error: unknown) {
      const id = active.kind === "cli" ? active.id : "";
      if (id) {
        setRowErrors((errors) => ({
          ...errors,
          [id]: saveErrorMessage(error, id, t),
        }));
      }
    }
  };

  const replaceProfile = (updated: ProviderProfile) => {
    setLoad((current) =>
      current.status === "ready"
        ? {
            ...current,
            profiles: current.profiles.map((profile) =>
              profile.id === updated.id ? updated : profile,
            ),
          }
        : current,
    );
  };

  const createProfile = async (input: ProviderProfileInput) => {
    const created = await api.createProvider(input);
    setLoad((current) =>
      current.status === "ready"
        ? { ...current, profiles: [created, ...current.profiles] }
        : current,
    );
    setSelected(`${PROFILE_PREFIX}${created.id}`);
    return created;
  };

  const saveProfileInfo = async (profileId: string, input: ProviderProfileInput) => {
    const updated = await api.updateProvider(profileId, input);
    replaceProfile(updated);
    return updated;
  };

  const saveProfileKey = async (profileId: string, apiKey: string) => {
    const updated = await api.saveProviderKey(profileId, apiKey);
    replaceProfile(updated);
    return updated;
  };

  const saveProfileModels = async (
    profileId: string,
    models: ProviderProfileModelInput[],
  ) => {
    const updated = await api.saveProviderModels(profileId, models);
    replaceProfile(updated);
    return updated;
  };

  const deleteProfile = async (profileId: string) => {
    await api.deleteProvider(profileId);
    setLoad((current) =>
      current.status === "ready"
        ? {
            ...current,
            profiles: current.profiles.filter((profile) => profile.id !== profileId),
          }
        : current,
    );
    setSelected(PROVIDER_ENGINE_ID);
    setScreen("list");
  };

  const chooseProfile = async (profile: ProviderProfile, model: string | null) => {
    const updated = await api.saveSettings({
      tutor_backend: { kind: "profile", profile_id: profile.id, model },
    });
    onSettingsSaved(updated);
  };

  const selectedProfile =
    load.status === "ready" && selected.startsWith(PROFILE_PREFIX)
      ? (load.profiles.find(
          (profile) => `${PROFILE_PREFIX}${profile.id}` === selected,
        ) ?? null)
      : null;
  const selectedBackend =
    load.status === "ready" &&
    selected !== PROVIDER_ENGINE_ID &&
    !selected.startsWith(PROFILE_PREFIX)
      ? (load.backends.find((backend) => backend.id === selected) ?? null)
      : null;
  // Read beside selectedBackend so the detail render never reads a pending load.
  const selectedPrefs =
    load.status === "ready" && selectedBackend
      ? (load.prefs[selectedBackend.id] ?? { enabled: true, display_name: null })
      : { enabled: true, display_name: null };
  // The API provider's switch lost its rail row; it lives at the foot of the
  // editor now, reading the same prefs map under the provider engine id.
  const providerPrefs =
    load.status === "ready"
      ? (load.prefs[PROVIDER_ENGINE_ID] ?? { enabled: true, display_name: null })
      : { enabled: true, display_name: null };

  const detail = (
    <div aria-live="polite" className="min-w-0">
      {selected === PROVIDER_ENGINE_ID ? (
        <div className="grid gap-5">
          {providerDetail}
          {load.status === "ready" ? (
            <div
              data-provider-prefs="true"
              className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-card px-4 py-3"
            >
              <p className="min-w-0 text-size-sm font-label text-foreground">
                {t("API provider")}
              </p>
              <Toggle
                checked={providerPrefs.enabled}
                disabled={!canEdit || toggleBusy || !load.enginesAvailable}
                onChange={(enabled) => void toggleEngine(PROVIDER_ENGINE_ID, enabled)}
                label={t("Offer {{engine}} in the tutor backend picker", {
                  engine: t("API provider"),
                })}
              />
            </div>
          ) : null}
        </div>
      ) : selectedProfile ? (
        <ProviderProfileDetail
          key={selectedProfile.id}
          profile={selectedProfile}
          active={activeProfileId === selectedProfile.id}
          activeModel={
            activeProfileId === selectedProfile.id && active.kind === "provider"
              ? (active.model ?? null)
              : null
          }
          canEdit={canEdit}
          onSaveInfo={(input) => saveProfileInfo(selectedProfile.id, input)}
          onSaveKey={(apiKey) => saveProfileKey(selectedProfile.id, apiKey)}
          onSaveModels={(models) => saveProfileModels(selectedProfile.id, models)}
          onDelete={() => deleteProfile(selectedProfile.id)}
          onUse={(model) => chooseProfile(selectedProfile, model)}
          onUseProvider={() => chooseApiProvider()}
          onBack={() => setScreen("list")}
          onToggleEnabled={(enabled) => void toggleProfile(selectedProfile.id, enabled)}
          toggleBusy={toggleBusy}
        />
      ) : selectedBackend ? (
        <EngineDetail
          key={`${selectedBackend.id}:${selectedPrefs.display_name ?? ""}`}
          backend={selectedBackend}
          prefs={selectedPrefs}
          activeForTool={active.kind === "cli" && active.id === selectedBackend.id}
          activeModel={active.kind === "cli" ? active.model : null}
          busy={busyKey === selectedBackend.id || busyKey === "provider"}
          rowError={rowErrors[selectedBackend.id] || null}
          nameBusy={nameBusy}
          nameError={nameError}
          onUse={(backend, model) => void chooseBackend(backend, model)}
          onUseProvider={() => void chooseProvider()}
          onRetry={retry}
          onSaveName={(engineId, name) => void saveName(engineId, name)}
          onBack={() => setScreen("list")}
        />
      ) : (
        providerDetail
      )}
    </div>
  );

  // The tutor strip's name and model. A profile names its own model; the API
  // provider is named like the page's Provider select names it: the settings'
  // provider list when it has entries, the built-in catalog otherwise.
  const provider = settings?.provider ?? null;
  const providerChoices = settings?.providers?.length
    ? settings.providers
    : AGENT_PROVIDERS;
  const providerDisplayName =
    provider !== null
      ? (providerChoices.find((entry) => entry.id === provider)?.label ?? provider)
      : null;
  const tutorName =
    activeProfileId && load.status === "ready"
      ? (load.profiles.find((profile) => profile.id === activeProfileId)?.name ?? null)
      : active.kind === "cli"
        ? (load.status === "ready"
            ? (load.backends.find((backend) => backend.id === active.id)?.label ?? active.id)
            : active.id)
        : providerDisplayName;
  const tutorModel =
    active.kind === "cli" ? active.model : (active.model ?? settings?.model ?? null);

  return (
    <div className="grid gap-5">
      <div
        data-tutor-strip="true"
        className={`${workspaceCardClass(false)} flex flex-wrap items-center justify-between gap-3 bg-info-surface px-4 py-3`}
      >
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-size-sm text-foreground">
          <Info aria-hidden className="size-4 shrink-0 text-info-foreground" />
          <span className="font-label">{t("Tutor endpoint")}:</span>
          <span className="font-strong">{tutorName ?? t("No provider chosen")}</span>
          {tutorModel ? (
            <>
              <span aria-hidden className="text-muted-foreground">·</span>
              <span className="font-mono text-size-caption">{tutorModel}</span>
            </>
          ) : null}
        </p>
        {canEdit ? (
          <Button
            size="sm"
            variant="link"
            onClick={() => openDetail(PROVIDER_ENGINE_ID)}
          >
            {t("View config")}
          </Button>
        ) : null}
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-settings-split xl:gap-6">
        <div
          className={`flex min-w-0 flex-col gap-2.5 xl:sticky xl:top-4 ${screen === "detail" ? "hidden xl:flex" : ""}`}
        >
          {load.status === "loading" ? (
            <div
              role="status"
              aria-label={t("Loading your installed AI tools.")}
              className="grid gap-2"
            >
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : null}

          {load.status === "error" ? (
            <InlineAlert
              tone="danger"
              title={t("We couldn't read the AI tools installed on this computer.")}
              action={
                <Button size="sm" variant="secondary" onClick={retry}>
                  {t("Try again")}
                </Button>
              }
            />
          ) : null}

          {load.status === "ready" ? (
            <>
              {toggleError ? (
                <InlineAlert tone="danger" appearance="plain">
                  {toggleError}
                </InlineAlert>
              ) : null}
              {load.profilesError ? (
                <InlineAlert tone="warning" appearance="plain">
                  {t("We couldn't read your saved providers. Reload the page to try again.")}
                </InlineAlert>
              ) : null}

              <section aria-labelledby="your-providers-heading" className="grid gap-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <h3 id="your-providers-heading" className="text-size-caption font-label uppercase tracking-wide text-muted-foreground">
                    {t("Your providers")}
                  </h3>
                  <ProviderCreateCard canEdit={canEdit} onCreate={createProfile} />
                </div>
                <ul aria-label={t("Your providers")} className="grid gap-2">
                  {load.profiles.map((profile) => (
                    <ProfileRailRow
                      key={profile.id}
                      profile={profile}
                      selected={selected === `${PROFILE_PREFIX}${profile.id}`}
                      onSelect={() => openDetail(`${PROFILE_PREFIX}${profile.id}`)}
                      active={activeProfileId === profile.id}
                      canEdit={canEdit}
                      busy={toggleBusy}
                      onToggle={(enabled) => void toggleProfile(profile.id, enabled)}
                    />
                  ))}
                </ul>
                {load.profiles.length === 0 ? (
                  <p className="px-1 text-size-compact text-muted-foreground">
                    {t("No providers yet. Add one to use your own endpoint.")}
                  </p>
                ) : null}
              </section>

              <section aria-labelledby="built-in-heading" className="grid gap-2">
                <h3 id="built-in-heading" className="px-1 text-size-caption font-label uppercase tracking-wide text-muted-foreground">
                  {t("Built-in")}
                </h3>
                <ul aria-label={t("Built-in")} className="grid gap-2">
                  {load.enginesAvailable
                    ? load.backends.map((backend) => (
                        <EngineRailRow
                          key={backend.id}
                          backend={backend}
                          prefs={load.prefs[backend.id] ?? { enabled: true, display_name: null }}
                          selected={selected === backend.id}
                          onSelect={() => openDetail(backend.id)}
                          active={active.kind === "cli" && active.id === backend.id}
                          canEdit={canEdit}
                          busy={toggleBusy}
                          onToggle={(enabled) => void toggleEngine(backend.id, enabled)}
                        />
                      ))
                    : null}
                </ul>
                {load.enginesAvailable && load.backends.length === 0 ? (
                  <p className="px-1 text-size-compact text-muted-foreground">
                    {t("No AI tools were detected on this computer.")}
                  </p>
                ) : null}
                {!load.enginesAvailable ? (
                  <p className="px-1 text-size-compact text-muted-foreground">
                    {t(
                      "Own-account AI tools are off on this deployment. Your saved providers and the API provider still work.",
                    )}
                  </p>
                ) : null}
              </section>
            </>
          ) : null}
        </div>

        <div className={screen === "list" ? "hidden xl:block min-w-0" : "min-w-0"}>{detail}</div>
      </div>
    </div>
  );
}

function savePrefsErrorMessage(
  error: unknown,
  t: (key: string, values?: Record<string, unknown>) => string,
): string {
  if (error instanceof PlatformApiError) {
    if (error.status === 403 || error.code === "forbidden")
      return t("You do not have permission to change this setting.");
    if (error.status === 404 || error.code === "not_found")
      return t("This setting is no longer available. Reload the page.");
  }
  return agentErrorMessage(error);
}
