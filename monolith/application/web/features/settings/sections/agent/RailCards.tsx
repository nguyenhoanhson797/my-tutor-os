"use client";

import type { ReactNode } from "react";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  CircleSlash,
  KeyRound,
  Server,
  TriangleAlert,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/shared/ui";
import type { AgentBackend } from "@/lib/agent-backends";
import type { BackendPrefs, ProviderProfile } from "@/lib/agent-settings";
import { workspaceCardClass } from "@/features/settings/components/WorkspaceShell";
import { BACKEND_GLYPHS, rowState, rowStatus } from "./backendStatus";

/** The selected-key prefix for a saved provider profile. */
export const PROFILE_PREFIX = "profile:";

type Dot = { tone: "ok" | "bad" | "idle"; label: string };

/**
 * Whether the chat can use a saved provider, and if not, the piece that is missing.
 * Ready needs the switch on, a key, and at least one model; anything else names the gap.
 */
export type ProfileReadiness = "disabled" | "no_key" | "no_models" | "ready";

export function profileReadiness(profile: ProviderProfile): ProfileReadiness {
  if (!profile.enabled) return "disabled";
  if (!profile.has_key) return "no_key";
  if (profile.models.length === 0) return "no_models";
  return "ready";
}

/** The pill wording for a readiness state, shared by the rail row and the detail header. */
export function profileReadinessLabel(
  readiness: ProfileReadiness,
  t: (key: string, values?: Record<string, unknown>) => string,
): string {
  return readiness === "ready"
    ? t("Ready")
    : readiness === "disabled"
      ? t("Disabled")
      : readiness === "no_key"
        ? t("Needs setup")
        : t("Incomplete");
}

/** The rail-row subtitle: the provider kind plus how many models it carries. */
export function customModelCountLabel(
  count: number,
  t: (key: string, values?: Record<string, unknown>) => string,
): string {
  return count === 1
    ? t("Custom · 1 model")
    : t("Custom · {{count}} models", { count });
}

/** The detail-header subtitle, with the singular form for exactly one model. */
export function customProviderModelLabel(
  count: number,
  t: (key: string, values?: Record<string, unknown>) => string,
): string {
  return count === 1
    ? t("Custom provider with 1 model")
    : t("Custom provider with {{count}} models", { count });
}

/**
 * The icon-plus-text status pill for a saved provider. It keeps the row's
 * `role="img"` label contract (the label is the pill text), so the harness
 * readout and assistive tech read the same state the eye sees.
 */
export function ProfileStatusPill({ profile }: { profile: ProviderProfile }) {
  const { t } = useTranslation();
  const readiness = profileReadiness(profile);
  const label = profileReadinessLabel(readiness, t);
  const tone =
    readiness === "ready"
      ? "border-success/20 bg-success-surface text-success-foreground"
      : readiness === "disabled"
        ? "border-border bg-muted text-muted-foreground"
        : "border-warning/20 bg-warning-surface text-warning-foreground";
  const Icon =
    readiness === "ready"
      ? CheckCircle2
      : readiness === "disabled"
        ? CircleSlash
        : readiness === "no_key"
          ? TriangleAlert
          : AlertCircle;
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-size-micro font-label",
        tone,
      )}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {label}
    </span>
  );
}

const DOT_CLASS: Record<Dot["tone"], string> = {
  ok: "bg-success",
  bad: "bg-destructive",
  idle: "bg-border",
};

const tutorChipClass =
  "shrink-0 rounded-control bg-surface-muted px-1.5 py-0.5 text-size-caption text-foreground";

/**
 * One row of the rail: a glyph tile, a name, and the tutor chip when active.
 * Built-in rows keep the compact one-line form with a status dot; a saved
 * provider row stacks its subtitle and status pill under a bold name.
 */
function RailRow({
  selected,
  onSelect,
  glyph,
  title,
  subtitle,
  statusPill,
  dot,
  tutor,
  trailing,
}: {
  selected: boolean;
  onSelect: () => void;
  glyph: ReactNode;
  title: string;
  subtitle?: string;
  statusPill?: ReactNode;
  dot?: Dot;
  tutor: boolean;
  trailing?: ReactNode;
}) {
  const { t } = useTranslation();
  const stacked = subtitle !== undefined || statusPill !== undefined;
  return (
    <div
      className={cn("flex w-full min-w-0 items-center gap-2 px-3 py-2.5", workspaceCardClass(selected))}
    >
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-control text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
      >
        <span
          aria-hidden
          className={cn(
            "flex shrink-0 items-center justify-center rounded-control bg-surface-muted",
            stacked ? "size-9 [&_svg]:size-5" : "size-7 [&_svg]:size-4",
          )}
        >
          {glyph}
        </span>
        {stacked ? (
          <span className="grid min-w-0 flex-1 gap-1">
            <span className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-size-sm font-strong text-foreground">
                {title}
              </span>
              {tutor ? <span className={cn(tutorChipClass, "shrink-0")}>{t("Tutor")}</span> : null}
            </span>
            {subtitle ? (
              <span className="truncate text-size-caption text-muted-foreground">{subtitle}</span>
            ) : null}
            {statusPill}
          </span>
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate text-size-sm font-label text-foreground">
              {title}
            </span>
            {tutor ? <span className={tutorChipClass}>{t("Tutor")}</span> : null}
            {dot ? (
              <span
                role="img"
                aria-label={dot.label}
                title={dot.label}
                className={cn("inline-block size-2 shrink-0 rounded-full", DOT_CLASS[dot.tone])}
              />
            ) : null}
          </>
        )}
      </button>
      {trailing}
    </div>
  );
}

/** One of the owner's saved providers: a named row with its readiness, the tutor chip and the enable switch. */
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
        subtitle={customModelCountLabel(profile.models.length, t)}
        statusPill={<ProfileStatusPill profile={profile} />}
        tutor={active}
        trailing={
          <ToggleSlot
            checked={profile.enabled}
            disabled={!canEdit || busy}
            onChange={onToggle}
            label={t("Enable {{provider}}", { provider: profile.name })}
            size="lg"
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
 * The enable switch in a rail row. It stops the row's click so flipping it does
 * not open the row; `offLabel`, when given, words the off state the switch
 * alone cannot. Saved-provider rows pass the larger size and no off label:
 * their status pill already says Disabled.
 */
function ToggleSlot({
  checked,
  disabled,
  onChange,
  label,
  offLabel,
  size = "sm",
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (enabled: boolean) => void;
  label: string;
  offLabel?: string;
  size?: "sm" | "lg";
}) {
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {!checked && offLabel ? (
        <span className="text-size-caption text-muted-foreground">{offLabel}</span>
      ) : null}
      <EnableToggle checked={checked} disabled={disabled} onChange={onChange} label={label} size={size} />
    </span>
  );
}

/**
 * The larger (44x24) switch scoped to the saved-provider rows and their detail
 * header. The built-in rows keep the compact switch, so no other switch in the
 * app changes size with this work.
 */
export function ProfileEnableToggle({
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
    <EnableToggle checked={checked} disabled={disabled} onChange={onChange} label={label} size="lg" />
  );
}

function EnableToggle({
  checked,
  disabled,
  onChange,
  label,
  size = "sm",
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (enabled: boolean) => void;
  label: string;
  size?: "sm" | "lg";
}) {
  const large = size === "lg";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex shrink-0 items-center outline-none transition-[background-color,box-shadow] duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
        large ? "h-6 w-11 rounded-full" : "h-4 w-7 rounded-control",
        checked ? "bg-success" : "bg-border",
        disabled && "opacity-50",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute inline-block rounded-full bg-canvas shadow-control transition-[left] duration-150",
          large ? "size-5" : "size-3",
          checked ? (large ? "left-1/2" : "left-3.5") : "left-0.5",
        )}
      />
    </button>
  );
}
