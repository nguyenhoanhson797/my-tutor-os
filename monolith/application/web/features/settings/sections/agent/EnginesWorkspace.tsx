"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Bot,
  KeyRound,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { PlatformApiError } from "@/shared/api/platform";
import { Button, InlineAlert, Skeleton, cn } from "@/shared/ui";
import {
  agentErrorMessage,
  createAgentSettingsApi,
  type AgentSettings,
  type BackendPrefs,
  type TutorBackend,
} from "@/lib/agent-settings";
import type { AgentBackend } from "@/lib/agent-backends";
import {
  workspaceCardClass,
  WorkspaceSplit,
} from "@/features/settings/components/WorkspaceShell";
import {
  BACKEND_GLYPHS,
  saveErrorMessage,
} from "./backendStatus";
import EngineDetail from "./EngineDetail";

const PROVIDER_ENGINE_ID = "provider";

type Load =
  | { status: "loading" }
  | { status: "absent" }
  | { status: "error" }
  | {
      status: "ready";
      backends: AgentBackend[];
      prefs: Record<string, BackendPrefs>;
      providerPrefs: BackendPrefs;
    };

/**
 * The AI & Models master–detail: a rail of engines (the API provider row plus
 * every detected own-account tool), each with a status line and the enable
 * toggle that offers or withdraws it from the tutor backend picker, beside the
 * selected engine's editor.
 *
 * Detection and prefs come from `/agent/backends` and `/agent/backends/prefs`.
 * A 404 from the backends route (its flag off) renders nothing, exactly like
 * the section this workspace grew out of — the page then stays a plain column.
 * The tutor choice saves here (the rows carry it) and lands on the page through
 * `onSettingsSaved`; the toggles and display names are the workspace's own.
 */
export default function EnginesWorkspace({
  settings,
  canEdit,
  providerDetail,
  onSettingsSaved,
}: {
  settings: AgentSettings | null;
  canEdit: boolean;
  /** The API provider engine's editor, owned by the page (provider, model, key). */
  providerDetail: ReactNode;
  /** Applies a whole settings payload the workspace fetched (a tutor choice save). */
  onSettingsSaved: (settings: AgentSettings) => void;
}) {
  const { t } = useTranslation();
  const api = useMemo(() => createAgentSettingsApi(), []);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string>(PROVIDER_ENGINE_ID);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [nameBusy, setNameBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    // The choice lives in the agent settings; the rows come from detection.
    // A 404 from the backends route means the deployment has it off: render
    // nothing, exactly as before the section existed.
    Promise.allSettled([
      api.loadBackends(controller.signal),
      api.loadBackendPrefs(controller.signal),
    ]).then(([backendsResult, prefsResult]) => {
      if (!active) return;
      if (
        backendsResult.status === "rejected" &&
        backendsResult.reason instanceof PlatformApiError &&
        backendsResult.reason.status === 404
      ) {
        setLoad({ status: "absent" });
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
            providerPrefs: { enabled: true, display_name: null },
          });
          return;
        }
        setLoad({ status: "error" });
        return;
      }
      setLoad({
        status: "ready",
        backends: backendsResult.value,
        prefs: prefsResult.value.prefs,
        providerPrefs: prefsResult.value.provider_prefs,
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

  const active: TutorBackend = settings?.tutor_backend ?? { kind: "provider" };

  const applyPrefs = (current: Load, engineId: string, prefs: BackendPrefs): Load => {
    if (current.status !== "ready") return current;
    if (engineId === PROVIDER_ENGINE_ID) {
      return { ...current, providerPrefs: prefs };
    }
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

  const chooseProvider = async () => {
    setBusyKey("provider");
    setRowErrors({});
    try {
      const updated = await api.saveSettings({ tutor_backend: { kind: "provider" } });
      onSettingsSaved(updated);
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

  const selectedBackend =
    load.status === "ready" && selected !== PROVIDER_ENGINE_ID
      ? (load.backends.find((backend) => backend.id === selected) ?? null)
      : null;
  // Read beside selectedBackend so the detail render never reads a pending load.
  const selectedPrefs =
    load.status === "ready" && selectedBackend
      ? (load.prefs[selectedBackend.id] ?? { enabled: true, display_name: null })
      : { enabled: true, display_name: null };

  return (
    <WorkspaceSplit
      rail={
        <div className="flex min-w-0 flex-col gap-2.5 xl:sticky xl:top-4">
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
              <ul aria-label={t("Engines")} className="grid gap-2">
                <ProviderRailRow
                  selected={selected === PROVIDER_ENGINE_ID}
                  onSelect={() => setSelected(PROVIDER_ENGINE_ID)}
                  prefs={load.providerPrefs}
                  active={active.kind === "provider"}
                  canEdit={canEdit}
                  busy={toggleBusy}
                  onToggle={(enabled) => void toggleEngine(PROVIDER_ENGINE_ID, enabled)}
                />
                {load.backends.map((backend) => (
                  <EngineRailRow
                    key={backend.id}
                    backend={backend}
                    prefs={load.prefs[backend.id] ?? { enabled: true, display_name: null }}
                    selected={selected === backend.id}
                    onSelect={() => setSelected(backend.id)}
                    active={active.kind === "cli" && active.id === backend.id}
                    canEdit={canEdit}
                    busy={toggleBusy}
                    onToggle={(enabled) => void toggleEngine(backend.id, enabled)}
                  />
                ))}
              </ul>
              {load.backends.length === 0 ? (
                <p className="text-size-compact text-muted-foreground">
                  {t("No AI tools were detected on this computer.")}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      }
      detail={
        <div aria-live="polite" className="min-w-0">
          {selected === PROVIDER_ENGINE_ID ? (
            providerDetail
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
            />
          ) : null}
        </div>
      }
    />
  );
}

/** The API provider row: the tutor's default path, configured on the page itself. */
function ProviderRailRow({
  selected,
  onSelect,
  prefs,
  active,
  canEdit,
  busy,
  onToggle,
}: {
  selected: boolean;
  onSelect: () => void;
  prefs: BackendPrefs;
  active: boolean;
  canEdit: boolean;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <li data-engine="provider" data-active={active || undefined}>
      <RailCard
        selected={selected}
        onSelect={onSelect}
        glyph={<KeyRound size={16} aria-hidden />}
        title={prefs.display_name ?? t("API provider")}
        active={active}
        activeLabel={t("Used by your tutor")}
        prefs={prefs}
        canEdit={canEdit}
        busy={busy}
        onToggle={onToggle}
      />
    </li>
  );
}

function EngineRailRow({
  backend,
  prefs,
  selected,
  onSelect,
  active,
  canEdit,
  busy,
  onToggle,
}: {
  backend: AgentBackend;
  prefs: BackendPrefs;
  selected: boolean;
  onSelect: () => void;
  active: boolean;
  canEdit: boolean;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const Glyph = BACKEND_GLYPHS[backend.id] ?? Bot;
  return (
    <li data-engine={backend.id} data-backend={backend.id} data-active={active || undefined}>
      <RailCard
        selected={selected}
        onSelect={onSelect}
        glyph={<Glyph size={16} />}
        title={prefs.display_name ?? backend.label}
        active={active}
        activeLabel={t("Used by your tutor")}
        prefs={prefs}
        canEdit={canEdit}
        busy={busy}
        onToggle={onToggle}
      />
    </li>
  );
}

function RailCard({
  selected,
  onSelect,
  glyph,
  title,
  active,
  activeLabel,
  prefs,
  canEdit,
  busy,
  onToggle,
}: {
  selected: boolean;
  onSelect: () => void;
  glyph: ReactNode;
  title: string;
  active: boolean;
  activeLabel: string;
  prefs: BackendPrefs;
  canEdit: boolean;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        "w-full cursor-pointer px-3 py-2.5 text-left",
        workspaceCardClass(selected),
      )}
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-control bg-surface-muted [&_svg]:size-4"
        >
          {glyph}
        </span>
        <span className="min-w-0 flex-1 truncate text-size-sm font-label text-foreground">
          {title}
        </span>
        {active ? (
          <span
            title={activeLabel}
            className="inline-block size-2 shrink-0 rounded-full bg-success"
          >
            <span className="sr-only">{activeLabel}</span>
          </span>
        ) : null}
        <span
          className="shrink-0"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <EnableToggle
            checked={prefs.enabled}
            disabled={!canEdit || busy}
            onChange={onToggle}
            label={t("Offer {{engine}} in the tutor backend picker", { engine: title })}
            offLabel={t("Turned off — not offered")}
          />
        </span>
      </div>
    </div>
  );
}

/**
 * The rail's enable toggle: a switch, so one glance reads which engines the
 * tutor picker offers. `offLabel` sits beside it only while off, wording the
 * state the switch itself cannot.
 */
function EnableToggle({
  checked,
  disabled,
  onChange,
  label,
  offLabel,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (enabled: boolean) => void;
  label: string;
  offLabel: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {checked ? null : (
        <span className="text-size-caption text-muted-foreground">{offLabel}</span>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative inline-flex h-4 w-7 shrink-0 items-center rounded-control outline-none transition-[background-color,box-shadow] duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
          checked ? "bg-success" : "bg-border",
          disabled && "opacity-50",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "absolute inline-block size-3 rounded-full bg-canvas shadow-control transition-[left] duration-150",
            checked ? "left-3.5" : "left-0.5",
          )}
        />
      </button>
    </span>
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
