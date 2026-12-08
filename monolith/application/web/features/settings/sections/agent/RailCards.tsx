"use client";

import type { ReactNode } from "react";
import { Bot, KeyRound, Server } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/shared/ui";
import type { AgentBackend } from "@/lib/agent-backends";
import type { BackendPrefs, ProviderProfile } from "@/lib/agent-settings";
import { workspaceCardClass } from "@/features/settings/components/WorkspaceShell";
import { BACKEND_GLYPHS, rowState, rowStatus } from "./backendStatus";

/** The selected-key prefix for a saved provider profile. */
export const PROFILE_PREFIX = "profile:";

type Dot = { tone: "ok" | "bad" | "idle"; label: string };

const DOT_CLASS: Record<Dot["tone"], string> = {
  ok: "bg-success",
  bad: "bg-destructive",
  idle: "bg-border",
};

/** One row of the rail: a glyph, a name, a status dot, and the tutor chip when it is active. */
function RailRow({
  selected,
  onSelect,
  glyph,
  title,
  dot,
  tutor,
  trailing,
}: {
  selected: boolean;
  onSelect: () => void;
  glyph: ReactNode;
  title: string;
  dot: Dot;
  tutor: boolean;
  trailing?: ReactNode;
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
      className={cn("w-full cursor-pointer px-3 py-2.5 text-left", workspaceCardClass(selected))}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-control bg-surface-muted [&_svg]:size-4"
        >
          {glyph}
        </span>
        <span className="min-w-0 flex-1 truncate text-size-sm font-label text-foreground">
          {title}
        </span>
        {tutor ? (
          <span className="shrink-0 rounded-control bg-surface-muted px-1.5 py-0.5 text-size-caption text-foreground">
            {t("Tutor")}
          </span>
        ) : null}
        <span
          role="img"
          aria-label={dot.label}
          title={dot.label}
          className={cn("inline-block size-2 shrink-0 rounded-full", DOT_CLASS[dot.tone])}
        />
        {trailing}
      </div>
    </div>
  );
}

/** One of the owner's saved providers: a named row with its key status, the tutor chip and the enable switch. */
export function ProfileRailRow({
  profile,
  selected,
  onSelect,
  active,
  canEdit,
  busy,
  onToggle,
}: {
  profile: ProviderProfile;
  selected: boolean;
  onSelect: () => void;
  active: boolean;
  canEdit: boolean;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const status = !profile.enabled
    ? { tone: "idle" as const, label: t("Disabled") }
    : profile.has_key
      ? { tone: "ok" as const, label: t("Ready") }
      : { tone: "bad" as const, label: t("Key missing") };
  return (
    <li
      data-profile={profile.id}
      data-engine={`${PROFILE_PREFIX}${profile.id}`}
      data-active={active || undefined}
    >
      <RailRow
        selected={selected}
        onSelect={onSelect}
        glyph={<Server size={16} aria-hidden />}
        title={profile.name}
        dot={status}
        tutor={active}
        trailing={
          <ToggleSlot
            checked={profile.enabled}
            disabled={!canEdit || busy}
            onChange={onToggle}
            label={t("Enable {{provider}}", { provider: profile.name })}
            offLabel={t("Disabled")}
          />
        }
      />
    </li>
  );
}

/** The platform API provider, the first built-in row. Its switch offers it to the tutor picker. */
export function ApiProviderRailRow({
  selected,
  onSelect,
  prefs,
  configured,
  active,
  canEdit,
  canToggle,
  busy,
  onToggle,
}: {
  selected: boolean;
  onSelect: () => void;
  prefs: BackendPrefs;
  configured: boolean;
  active: boolean;
  canEdit: boolean;
  /** False when the own-account surface is off: the prefs route is not there. */
  canToggle: boolean;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const title = prefs.display_name ?? t("API provider");
  return (
    <li data-engine="provider" data-active={active || undefined}>
      <RailRow
        selected={selected}
        onSelect={onSelect}
        glyph={<KeyRound size={16} aria-hidden />}
        title={title}
        dot={
          configured
            ? { tone: "ok", label: t("Key saved") }
            : { tone: "idle", label: t("Not configured") }
        }
        tutor={active}
        trailing={
          <ToggleSlot
            checked={prefs.enabled}
            disabled={!canEdit || busy || !canToggle}
            onChange={onToggle}
            label={t("Offer {{engine}} in the tutor backend picker", { engine: title })}
            offLabel={t("Turned off — not offered")}
          />
        }
      />
    </li>
  );
}

/** A detected own-account CLI tool. Its status dot reads the tool's state, and the switch offers it. */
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
  const state = rowState(backend);
  const title = prefs.display_name ?? backend.label;
  const tone: Dot["tone"] =
    state === "ready" || state === "selectable_default"
      ? "ok"
      : state === "error"
        ? "bad"
        : "idle";
  return (
    <li data-engine={backend.id} data-backend={backend.id} data-active={active || undefined}>
      <RailRow
        selected={selected}
        onSelect={onSelect}
        glyph={<Glyph size={16} />}
        title={title}
        dot={{ tone, label: rowStatus(state, t).label }}
        tutor={active}
        trailing={
          <ToggleSlot
            checked={prefs.enabled}
            disabled={!canEdit || busy}
            onChange={onToggle}
            label={t("Offer {{engine}} in the tutor backend picker", { engine: title })}
            offLabel={t("Turned off — not offered")}
          />
        }
      />
    </li>
  );
}

/**
 * The built-in enable switch. It stops the row's click so flipping it does not
 * open the row; `offLabel` words the off state the switch alone cannot.
 */
function ToggleSlot({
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
    <span
      className="inline-flex shrink-0 items-center gap-1.5"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {checked ? null : (
        <span className="text-size-caption text-muted-foreground">{offLabel}</span>
      )}
      <EnableToggle checked={checked} disabled={disabled} onChange={onChange} label={label} />
    </span>
  );
}

function EnableToggle({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (enabled: boolean) => void;
  label: string;
}) {
  return (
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
  );
}
