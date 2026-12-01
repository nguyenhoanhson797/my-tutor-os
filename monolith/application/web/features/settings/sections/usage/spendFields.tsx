"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Field, InlineAlert } from "@/shared/ui";
import { inputClass, subPanelClass } from "@/features/settings/components/shared";
import {
  agentErrorMessage,
  formatCount,
  formatUsd,
  type AgentSpendLimits,
  type AgentSpendLayer,
  type AgentSpendMember,
  type AgentSpendValues,
  type SaveLimitsInput,
} from "@/lib/agent-settings";

/**
 * The building blocks of the Usage & limits page: one editable scope's fields
 * (with per-field source labels, inherit-by-blank and client-side zero and
 * ceiling checks), the read-only view, the operator ceiling card and the
 * per-member override row. The page composes these into the three scopes.
 */

export const USD_FIELDS = ["daily_usd", "monthly_usd"] as const;
const TOKEN_FIELDS = ["daily_tokens", "monthly_tokens"] as const;
const SPEND_FIELDS = [...USD_FIELDS, ...TOKEN_FIELDS] as const;
export type SpendField = (typeof SPEND_FIELDS)[number];

export type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The tasks-per-day cap for one layer, read from `limits.run.daily_tasks`. */
export type DailyTasksState = {
  /** The stored value for this layer (self: `user`, workspace: `tenant`). */
  current: number | null;
  ceiling: number;
  /** Where the effective number came from, for the source hint. */
  source: string | null;
};

export function fieldLabel(name: SpendField, t: Translate): string {
  switch (name) {
    case "daily_usd":
      return t("Daily spend (USD)");
    case "monthly_usd":
      return t("Monthly spend (USD)");
    case "daily_tokens":
      return t("Daily tokens");
    default:
      return t("Monthly tokens");
  }
}

/** `null` inherits; zero and non-numbers are refused before any request. */
type Parsed = { value: number | null; reason: "invalid" | "above_ceiling" | null };

function parseField(raw: string, ceiling: number | null, integer: boolean): Parsed {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null, reason: null };
  const normalized = trimmed.replace(/[\s_,]/g, "").replace(",", ".");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return { value: null, reason: "invalid" };
  if (integer && !Number.isInteger(parsed)) return { value: null, reason: "invalid" };
  if (ceiling != null && parsed > ceiling) return { value: parsed, reason: "above_ceiling" };
  return { value: parsed, reason: null };
}

function fieldErrorMessage(
  reason: "invalid" | "above_ceiling" | null,
  ceiling: number | null,
  t: Translate,
): string | undefined {
  if (reason === "invalid")
    return t("Enter a number greater than zero, or leave it empty to inherit.");
  if (reason === "above_ceiling") return t("Maximum is {{max}}.", { max: formatCount(ceiling) });
  return undefined;
}

function draftValue(value: number | null | undefined): string {
  return value == null ? "" : String(value);
}

/** Source text for one field of the caller's own layer: what actually binds. */
export function selfSourceLabel(
  spend: AgentSpendLimits,
  field: SpendField,
  t: Translate,
): string {
  if (spend.self?.[field] != null) return t("Set here");
  if (spend.workspace?.[field] != null) return t("Inherited from workspace");
  if (spend.ceiling?.[field] != null) return t("Operator ceiling");
  return t("Not set");
}

/** Source text for one field of the workspace layer. */
export function workspaceSourceLabel(
  spend: AgentSpendLimits,
  field: SpendField,
  t: Translate,
): string {
  if (spend.workspace?.[field] != null) return t("Set here");
  if (spend.ceiling?.[field] != null) return t("Operator ceiling");
  return t("Not set in this workspace");
}

/** Source text for one field of the member-default layer. */
export function memberDefaultSourceLabel(
  spend: AgentSpendLimits,
  field: SpendField,
  t: Translate,
): string {
  if (spend.member_default?.[field] != null) return t("Set here");
  return t("Not set in this workspace");
}

/** Source text for an effective value the server reports (`source: "user"`, ...). */
export function layerSourceLabel(source: string | null | undefined, t: Translate): string {
  if (!source) return t("Not set");
  if (source === "self" || source === "user") return t("Set here");
  if (source === "workspace" || source === "tenant") return t("Inherited from workspace");
  if (source === "operator" || source === "ceiling") return t("Operator ceiling");
  return t("Platform setting");
}

function fieldDisplay(name: SpendField, value: number, t: Translate): string {
  if (name === "daily_usd") return t("{{usd}} per day", { usd: formatUsd(value) });
  if (name === "monthly_usd") return t("{{usd}} per month", { usd: formatUsd(value) });
  if (name === "daily_tokens")
    return t("{{tokens}} tokens per day", { tokens: formatCount(value) });
  return t("{{tokens}} tokens per month", { tokens: formatCount(value) });
}

export function layerSignature(
  layer: AgentSpendLayer | null,
  dailyTasks: DailyTasksState | null,
) {
  return JSON.stringify([layer ?? null, dailyTasks ?? null]);
}

type Draft = Record<string, string>;

function initialDraft(
  layer: AgentSpendLayer | null,
  dailyTasks: DailyTasksState | null | undefined,
): Draft {
  const draft: Draft = {};
  for (const name of SPEND_FIELDS) draft[name] = draftValue(layer?.[name]);
  draft.daily_tasks = draftValue(dailyTasks?.current);
  return draft;
}

interface SpendEditorProps {
  idPrefix: string;
  scope: SaveLimitsInput["scope"];
  /** The stored layer this editor writes. */
  layer: AgentSpendLayer | null;
  /** The operator ceiling; a value above it is refused before any request. */
  ceiling: AgentSpendValues | null;
  sourceLabel: (field: SpendField) => string;
  dailyTasks?: DailyTasksState | null;
  dailyTasksHint?: string;
  onSave: (input: SaveLimitsInput) => Promise<void>;
}

/**
 * One editable scope's fields. The parent re-keys this component when the
 * saved layer changes, so a save resets the draft to what the server stored.
 */
export function SpendEditor({
  idPrefix,
  scope,
  layer,
  ceiling,
  sourceLabel,
  dailyTasks,
  dailyTasksHint,
  onSave,
}: SpendEditorProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft>(() => initialDraft(layer, dailyTasks));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const ceilingOf = (name: SpendField) => ceiling?.[name] ?? null;
  const parsed = Object.fromEntries(
    SPEND_FIELDS.map((name) => [
      name,
      parseField(draft[name], ceilingOf(name), (TOKEN_FIELDS as readonly string[]).includes(name)),
    ]),
  ) as Record<SpendField, Parsed>;
  const parsedDailyTasks = dailyTasks
    ? parseField(draft.daily_tasks, dailyTasks.ceiling, true)
    : null;

  const originalOf = (name: SpendField) => layer?.[name] ?? null;
  const dirtyFields = SPEND_FIELDS.filter((name) => parsed[name].value !== originalOf(name));
  const dailyTasksDirty =
    dailyTasks != null &&
    parsedDailyTasks != null &&
    parsedDailyTasks.value !== dailyTasks.current;
  const invalid = SPEND_FIELDS.some((name) => parsed[name].reason !== null);
  const dailyTasksInvalid = parsedDailyTasks?.reason != null;
  const dirty = dirtyFields.length > 0 || dailyTasksDirty;

  function write(name: keyof Draft) {
    return (event: React.ChangeEvent<HTMLInputElement>) => {
      setDraft((current) => ({ ...current, [name]: event.target.value }));
      setNote(null);
      setError(null);
    };
  }

  function reset() {
    setDraft(initialDraft(layer, dailyTasks));
    setError(null);
    setNote(null);
  }

  async function save() {
    if (!dirty || invalid || dailyTasksInvalid) return;
    setSaving(true);
    setError(null);
    setNote(null);
    try {
      const body: SaveLimitsInput = { scope };
      for (const name of dirtyFields) body[name] = parsed[name].value;
      if (dailyTasksDirty && parsedDailyTasks) body.daily_tasks = parsedDailyTasks.value;
      await onSave(body);
      setNote(t("Limits saved."));
    } catch (failure) {
      setError(agentErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="grid gap-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <fieldset className="grid gap-4 sm:grid-cols-2" disabled={saving}>
        {SPEND_FIELDS.map((name) => (
          <Field
            key={name}
            label={fieldLabel(name, t)}
            hint={sourceLabel(name)}
            error={fieldErrorMessage(parsed[name].reason, ceilingOf(name), t)}
          >
            <input
              id={`${idPrefix}-${name}`}
              className={inputClass}
              inputMode="decimal"
              value={draft[name]}
              placeholder={t("Inherit")}
              onChange={write(name)}
            />
          </Field>
        ))}
        {dailyTasks ? (
          <Field
            label={`${t("Daily tasks")} (${t("tasks")})`}
            hint={dailyTasksHint}
            error={
              parsedDailyTasks
                ? fieldErrorMessage(parsedDailyTasks.reason, dailyTasks.ceiling, t)
                : undefined
            }
          >
            <input
              id={`${idPrefix}-daily-tasks`}
              className={inputClass}
              inputMode="numeric"
              value={draft.daily_tasks}
              placeholder={t("Inherit")}
              onChange={write("daily_tasks")}
            />
          </Field>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          size="sm"
          disabled={saving || !dirty || invalid || dailyTasksInvalid}
          loading={saving}
        >
          {t("Save limits")}
        </Button>
        {dirty && !saving ? (
          <Button type="button" variant="ghost" size="sm" onClick={reset}>
            {t("Discard")}
          </Button>
        ) : null}
        {note ? (
          <InlineAlert tone="success" appearance="plain" role="status">
            {note}
          </InlineAlert>
        ) : null}
        {error ? (
          <InlineAlert tone="danger" appearance="plain">
            {error}
          </InlineAlert>
        ) : null}
      </div>
    </form>
  );
}

/** Read-only rendering of the caller's effective caps, each with its source. */
export function SpendReadView({
  spend,
  dailyTasks,
}: {
  spend: AgentSpendLimits;
  dailyTasks: DailyTasksState | null;
}) {
  const { t } = useTranslation();
  return (
    <dl className="grid gap-4 text-size-compact sm:grid-cols-2">
      {SPEND_FIELDS.map((name) => {
        const value =
          spend.effective?.[name] ??
          spend.self?.[name] ??
          spend.workspace?.[name] ??
          spend.ceiling?.[name] ??
          null;
        return (
          <div key={name}>
            <dt className="text-size-micro text-muted-foreground">{fieldLabel(name, t)}</dt>
            <dd className="font-label text-foreground">
              {value == null ? t("Not set") : fieldDisplay(name, value, t)}
            </dd>
            <dd className="text-size-micro text-muted-foreground">
              {selfSourceLabel(spend, name, t)}
            </dd>
          </div>
        );
      })}
      {dailyTasks ? (
        <div>
          <dt className="text-size-micro text-muted-foreground">
            {t("Daily tasks")} ({t("tasks")})
          </dt>
          <dd className="font-label text-foreground">
            {dailyTasks.current != null
              ? `${formatCount(dailyTasks.current)} ${t("tasks")}`
              : t("Inherited")}
          </dd>
          <dd className="text-size-micro text-muted-foreground">
            {layerSourceLabel(dailyTasks.source, t)}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

/** The operator's hard ceiling, read-only: no workspace value may exceed it. */
export function CeilingCard({ ceiling }: { ceiling: AgentSpendLayer | null }) {
  const { t } = useTranslation();
  return (
    <div className={`px-4 py-3 ${subPanelClass}`}>
      <p className="text-size-micro font-label uppercase tracking-[0.14em] text-muted-foreground">
        {t("Operator ceiling (read-only)")}
      </p>
      <p className="mt-1 text-size-compact text-foreground">
        {ceiling?.daily_usd != null
          ? t("{{usd}} per day", { usd: formatUsd(ceiling.daily_usd) })
          : t("No daily ceiling")}
        {ceiling?.monthly_usd != null
          ? ` · ${t("{{usd}} per month", { usd: formatUsd(ceiling.monthly_usd) })}`
          : ""}
        {ceiling?.daily_tokens != null
          ? ` · ${t("{{tokens}} tokens per day", { tokens: formatCount(ceiling.daily_tokens) })}`
          : ""}
        {ceiling?.monthly_tokens != null
          ? ` · ${t("{{tokens}} tokens per month", { tokens: formatCount(ceiling.monthly_tokens) })}`
          : ""}
      </p>
      <p className="mt-1 text-size-micro text-muted-foreground">
        {t("Set by the operator. It cannot be changed from this workspace.")}
      </p>
    </div>
  );
}

/** One member: their name, what actually binds them, and their override. */
export function MemberRow({
  member,
  onSave,
}: {
  member: AgentSpendMember;
  onSave: (input: SaveLimitsInput) => Promise<void>;
}) {
  const { t } = useTranslation();
  const override = member.override ?? {};
  const [draft, setDraft] = useState({
    daily_usd: draftValue(override.daily_usd),
    monthly_usd: draftValue(override.monthly_usd),
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const parsed = {
    daily_usd: parseField(draft.daily_usd, null, false),
    monthly_usd: parseField(draft.monthly_usd, null, false),
  };
  const invalid = parsed.daily_usd.reason !== null || parsed.monthly_usd.reason !== null;
  const dirty =
    parsed.daily_usd.value !== (override.daily_usd ?? null) ||
    parsed.monthly_usd.value !== (override.monthly_usd ?? null);

  const effectiveParts: string[] = [];
  if (member.effective?.daily_usd != null)
    effectiveParts.push(t("{{usd}} per day", { usd: formatUsd(member.effective.daily_usd) }));
  if (member.effective?.monthly_usd != null)
    effectiveParts.push(t("{{usd}} per month", { usd: formatUsd(member.effective.monthly_usd) }));

  async function save() {
    if (!dirty || invalid) return;
    setSaving(true);
    setError(null);
    setNote(null);
    try {
      const body: SaveLimitsInput = { scope: "member", user_id: member.user_id };
      if (parsed.daily_usd.value !== (override.daily_usd ?? null))
        body.daily_usd = parsed.daily_usd.value;
      if (parsed.monthly_usd.value !== (override.monthly_usd ?? null))
        body.monthly_usd = parsed.monthly_usd.value;
      await onSave(body);
      setNote(t("Limits saved."));
    } catch (failure) {
      setError(agentErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border-t border-[color-mix(in_srgb,var(--border)_50%,transparent)] py-4 first:border-t-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-size-sm font-label text-foreground">
          {member.name || member.user_id}
        </span>
        <span className="text-size-micro text-muted-foreground">
          {effectiveParts.length ? effectiveParts.join(" · ") : t("Not set")}
        </span>
      </div>
      <form
        className="mt-3 grid gap-3 sm:grid-cols-2"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field
          label={t("Daily spend (USD)")}
          hint={override.daily_usd != null ? t("Set here") : t("Inherits workspace")}
          error={fieldErrorMessage(parsed.daily_usd.reason, null, t)}
        >
          <input
            id={`member-override-${member.user_id}-daily-usd`}
            className={inputClass}
            inputMode="decimal"
            value={draft.daily_usd}
            placeholder={t("Inherit")}
            onChange={(event) => {
              setDraft((current) => ({ ...current, daily_usd: event.target.value }));
              setNote(null);
              setError(null);
            }}
          />
        </Field>
        <Field
          label={t("Monthly spend (USD)")}
          hint={override.monthly_usd != null ? t("Set here") : t("Inherits workspace")}
          error={fieldErrorMessage(parsed.monthly_usd.reason, null, t)}
        >
          <input
            id={`member-override-${member.user_id}-monthly-usd`}
            className={inputClass}
            inputMode="decimal"
            value={draft.monthly_usd}
            placeholder={t("Inherit")}
            onChange={(event) => {
              setDraft((current) => ({ ...current, monthly_usd: event.target.value }));
              setNote(null);
              setError(null);
            }}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" size="sm" disabled={saving || !dirty || invalid} loading={saving}>
            {t("Save limits")}
          </Button>
          {note ? (
            <InlineAlert tone="success" appearance="plain" role="status">
              {note}
            </InlineAlert>
          ) : null}
          {error ? (
            <InlineAlert tone="danger" appearance="plain">
              {error}
            </InlineAlert>
          ) : null}
        </div>
      </form>
    </div>
  );
}
