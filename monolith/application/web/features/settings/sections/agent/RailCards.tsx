"use client";

import type { ReactNode } from "react";
import { Bot, KeyRound, Server } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/shared/ui";
import type { AgentBackend } from "@/lib/agent-backends";
import type { BackendPrefs, ProviderProfile } from "@/lib/agent-settings";
import { workspaceCardClass } from "@/features/settings/components/WorkspaceShell";
import { BACKEND_GLYPHS } from "./backendStatus";

/** The selected-key prefix for a saved provider profile. */
export const PROFILE_PREFIX = "profile:";

/** The API provider row: the tutor's default path, configured on the page itself. */
export function ProviderRailRow({
  selected,
  onSelect,
  prefs,
  active,
  canEdit,
  canToggle,
  busy,
  onToggle,
}: {
  selected: boolean;
  onSelect: () => void;
  prefs: BackendPrefs;
  active: boolean;
  canEdit: boolean;
  /** False when the own-account surface is off: the prefs route is not there. */
  canToggle: boolean;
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
        toggleDisabled={!canToggle}
        busy={busy}
        onToggle={onToggle}
      />
    </li>
  );
}

/** One of the owner's named provider profiles. It has no enable toggle: it is always offered. */
export function ProfileRailRow({
  profile,
  selected,
  onSelect,
  active,
}: {
  profile: ProviderProfile;
  selected: boolean;
  onSelect: () => void;
  active: boolean;
}) {
  const { t } = useTranslation();
  return (
    <li
      data-profile={profile.id}
      data-engine={`${PROFILE_PREFIX}${profile.id}`}
      data-active={active || undefined}
    >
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
            <Server size={16} />
          </span>
          <span className="min-w-0 flex-1 truncate text-size-sm font-label text-foreground">
            {profile.name}
          </span>
          {active ? (
            <span
              title={t("Used by your tutor")}
              className="inline-block size-2 shrink-0 rounded-full bg-success"
            >
              <span className="sr-only">{t("Used by your tutor")}</span>
            </span>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export function EngineRailRow({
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
  toggleDisabled,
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
  toggleDisabled?: boolean;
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
            disabled={!canEdit || busy || toggleDisabled}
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
