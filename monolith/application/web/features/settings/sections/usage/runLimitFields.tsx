"use client";

import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Field, InlineAlert } from "@/shared/ui";
import { inputClass, subPanelClass } from "@/features/settings/components/shared";
import {
  agentErrorMessage,
  agentFieldErrors,
  formatCount,
  formatUsd,
  type AgentRunLimits,
  type AgentSettings,
  type SaveSettingsInput,
} from "@/lib/agent-settings";
import type { Translate } from "./spendFields";

/**
 * The remaining #81 run-limit fields (item 29 remainder), in the layout the
 * #89 run-limits card shipped: grouped fields, an effective-value hint with
 * the rail as Max, empty to inherit, and a per-field Reset that clears the
 * override with `null` on save. Writes go through `PUT /agent/settings`
 * (`limits.run.user` for the caller, `limits.run.tenant` for a workspace);
 * the member-default layer has no run-limit write on the server, so there
 * is deliberately no member editor here.
 *
 * The field set is the twelve #81 SPECS names the #89 card did not ship.
 * A field the payload does not carry (an older server, a partial answer)
 * is not rendered, so no value or ceiling is ever invented. The five later
 * `build_*` SPECS fields are a separate course-build surface, not part of
 * this contract.
 */
export const RUN_LIMIT_FIELDS = [
  "max_cost_usd",
  "task_timeout_seconds",
  "completion_max_tokens",
  "completion_timeout_seconds",
  "max_input_chars",
  "prompt_max_chars",
  "context_max_total_chars",
  "home_context_max_chars",
  "history_max_messages",
  "history_max_message_chars",
  "max_quiz_blocks",
  "max_remembered",
] as const;

export type RunLimitField = (typeof RUN_LIMIT_FIELDS)[number];
export type RunLimitScope = "user" | "tenant";

type FieldSpec = {
  name: RunLimitField;
  /** Whole numbers only; the two USD/timeout-second fields accept a fraction. */
  integer: boolean;
  /** USD fields are shown as money in hints, everything else as a count. */
  money: boolean;
};

const FIELD_SPECS: Record<RunLimitField, FieldSpec> = {
  max_cost_usd: { name: "max_cost_usd", integer: false, money: true },
  task_timeout_seconds: { name: "task_timeout_seconds", integer: true, money: false },
  completion_max_tokens: { name: "completion_max_tokens", integer: true, money: false },
  completion_timeout_seconds: { name: "completion_timeout_seconds", integer: false, money: false },
  max_input_chars: { name: "max_input_chars", integer: true, money: false },
  prompt_max_chars: { name: "prompt_max_chars", integer: true, money: false },
  context_max_total_chars: { name: "context_max_total_chars", integer: true, money: false },
  home_context_max_chars: { name: "home_context_max_chars", integer: true, money: false },
  history_max_messages: { name: "history_max_messages", integer: true, money: false },
  history_max_message_chars: { name: "history_max_message_chars", integer: true, money: false },
  max_quiz_blocks: { name: "max_quiz_blocks", integer: true, money: false },
  max_remembered: { name: "max_remembered", integer: true, money: false },
};

type RunLimitGroup = {
  id: "run" | "input" | "history";
  fields: RunLimitField[];
};

const GROUPS: RunLimitGroup[] = [
  {
    id: "run",
    fields: [
      "max_cost_usd",
      "task_timeout_seconds",
      "completion_max_tokens",
      "completion_timeout_seconds",
    ],
  },
  {
    id: "input",
    fields: [
      "max_input_chars",
      "prompt_max_chars",
      "context_max_total_chars",
      "home_context_max_chars",
    ],
  },
  {
    id: "history",
    fields: [
      "history_max_messages",
      "history_max_message_chars",
      "max_quiz_blocks",
      "max_remembered",
    ],
  },
];

/** Literal `t()` calls, so the i18n audit can see every sentence. */
function fieldLabel(name: RunLimitField, t: Translate): string {
  switch (name) {
    case "max_cost_usd":
      return t("Maximum cost per run");
    case "task_timeout_seconds":
      return t("Task timeout");
    case "completion_max_tokens":
      return t("Completion tokens");
    case "completion_timeout_seconds":
      return t("Completion timeout");
    case "max_input_chars":
      return t("Request input length");
    case "prompt_max_chars":
      return t("Prompt length");
    case "context_max_total_chars":
      return t("Total context length");
    case "home_context_max_chars":
      return t("Home context length");
    case "history_max_messages":
      return t("History messages kept");
    case "history_max_message_chars":
      return t("History message length");
    case "max_quiz_blocks":
      return t("Quiz blocks per reply");
    case "max_remembered":
      return t("Facts remembered per reply");
  }
}

function fieldUnit(name: RunLimitField, t: Translate): string {
  switch (name) {
    case "max_cost_usd":
      return t("USD");
    case "task_timeout_seconds":
    case "completion_timeout_seconds":
      return t("seconds");
    case "completion_max_tokens":
      return t("tokens");
    case "max_input_chars":
    case "prompt_max_chars":
    case "context_max_total_chars":
    case "home_context_max_chars":
    case "history_max_message_chars":
      return t("characters");
    case "history_max_messages":
      return t("messages");
    case "max_quiz_blocks":
      return t("blocks");
    case "max_remembered":
      return t("facts");
  }
}

function groupTitle(id: RunLimitGroup["id"], t: Translate): string {
  switch (id) {
    case "run":
      return t("Run");
    case "input":
      return t("Input");
    case "history":
      return t("History and counts");
  }
}

function groupDescription(id: RunLimitGroup["id"], t: Translate): string {
  switch (id) {
    case "run":
      return t(
        "What one run may cost, and the size and timeout of a completion built outside the tool loop.",
      );
    case "input":
      return t(
        "How much text one request may carry, so a long paste cannot crowd out the answer.",
      );
    case "history":
      return t(
        "How much conversation history is kept, and how many items one reply may produce.",
      );
  }
}

function sourceLabel(source: string | null | undefined, t: Translate): string {
  if (source === "user") return t("Yours");
  if (source === "tenant") return t("Workspace");
  return t("Default");
}

function formatValue(name: RunLimitField, value: number): string {
  return FIELD_SPECS[name].money ? formatUsd(value) : formatCount(value);
}

/** Whether the payload carries this field's values and its rail. */
function isPresent(run: AgentRunLimits, name: RunLimitField): boolean {
  return (
    run.ceilings[name] != null &&
    run.resolved?.chat?.values?.[name] != null &&
    run.resolved?.build?.values?.[name] != null
  );
}

/** True when at least one remainder field is in the payload. */
export function hasRunLimitFields(run: AgentRunLimits | null | undefined): boolean {
  return !!run && RUN_LIMIT_FIELDS.some((name) => isPresent(run, name));
}

function effectiveHint(run: AgentRunLimits, name: RunLimitField, t: Translate): string {
  const chat = run.resolved.chat.values[name];
  const build = run.resolved.build.values[name];
  const chatSource = sourceLabel(run.resolved.chat.sources[name], t);
  const buildSource = sourceLabel(run.resolved.build.sources[name], t);
  const max = formatValue(name, run.ceilings[name]);
  if (chat === build && chatSource === buildSource) {
    return t("Now {{value}} ({{source}}). Max {{max}}.", {
      value: formatValue(name, chat),
      source: chatSource,
      max,
    });
  }
  return t("Now chat {{chat}} ({{chatSource}}), build {{build}} ({{buildSource}}). Max {{max}}.", {
    chat: formatValue(name, chat),
    chatSource,
    build: formatValue(name, build),
    buildSource,
    max,
  });
}

/** A positive number inside the rail, or the reason it is refused. `null` inherits. */
function parseField(
  raw: string,
  ceiling: number,
  integer: boolean,
): { value: number | null; reason: "invalid" | "above_ceiling" | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null, reason: null };
  const parsed = Number(trimmed.replace(/[\s_,]/g, "").replace(",", "."));
  if (!Number.isFinite(parsed) || parsed <= 0) return { value: null, reason: "invalid" };
  if (integer && !Number.isInteger(parsed)) return { value: null, reason: "invalid" };
  if (parsed > ceiling) return { value: parsed, reason: "above_ceiling" };
  return { value: parsed, reason: null };
}

function originalOf(run: AgentRunLimits, scope: RunLimitScope, name: RunLimitField): number | null {
  return run[scope]?.[name] ?? null;
}

function initialDraft(run: AgentRunLimits, scope: RunLimitScope): Record<string, string> {
  const draft: Record<string, string> = {};
  for (const name of RUN_LIMIT_FIELDS) {
    draft[name] = originalOf(run, scope, name)?.toString() ?? "";
  }
  return draft;
}

interface RunLimitEditorProps {
  run: AgentRunLimits;
  scope: RunLimitScope;
  idPrefix: string;
  onSave: (input: SaveSettingsInput) => Promise<AgentSettings>;
}

export function RunLimitEditor({ run, scope, idPrefix, onSave }: RunLimitEditorProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Record<string, string>>(() => initialDraft(run, scope));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});

  const presentGroups = GROUPS.map((group) => ({
    ...group,
    fields: group.fields.filter((name) => isPresent(run, name)),
  })).filter((group) => group.fields.length > 0);

  function isDirty(name: RunLimitField): boolean {
    return (draft[name] ?? "").trim() !== (originalOf(run, scope, name)?.toString() ?? "");
  }

  function localError(name: RunLimitField): string | undefined {
    if (!isDirty(name)) return undefined;
    const { reason } = parseField(draft[name], run.ceilings[name], FIELD_SPECS[name].integer);
    if (reason === "above_ceiling") {
      return t("Maximum is {{max}}.", { max: formatValue(name, run.ceilings[name]) });
    }
    if (reason === "invalid") {
      return FIELD_SPECS[name].integer
        ? t("Enter a whole number greater than zero.")
        : t("Enter a number greater than zero, or leave it empty to inherit.");
    }
    return undefined;
  }

  function remoteError(name: RunLimitField): string | undefined {
    const reason = serverErrors[`limits.run.${scope}.${name}`];
    if (!reason) return undefined;
    if (reason === "above_ceiling") {
      return t("Maximum is {{max}}.", { max: formatValue(name, run.ceilings[name]) });
    }
    if (reason === "must_be_positive") {
      return FIELD_SPECS[name].integer
        ? t("Enter a whole number greater than zero.")
        : t("Enter a number greater than zero, or leave it empty to inherit.");
    }
    return t("This limit is not valid.");
  }

  const dirtyNames = RUN_LIMIT_FIELDS.filter((name) => isPresent(run, name) && isDirty(name));
  const invalid = dirtyNames.some((name) => localError(name) !== undefined);

  async function save() {
    if (!dirtyNames.length || invalid) return;
    setSaving(true);
    setError(null);
    setNote(null);
    setServerErrors({});
    try {
      const updates: Record<string, number | null> = {};
      for (const name of dirtyNames) {
        updates[name] = parseField(draft[name], run.ceilings[name], FIELD_SPECS[name].integer).value;
      }
      const next = await onSave({ limits: { run: { [scope]: updates } } });
      if (next.limits.run) setDraft(initialDraft(next.limits.run, scope));
      setNote(t("Limits saved."));
    } catch (failure) {
      const fields = agentFieldErrors(failure);
      setServerErrors(fields);
      setError(
        Object.keys(fields).length
          ? t("Some limits were refused. Check the fields marked below.")
          : agentErrorMessage(failure),
      );
    } finally {
      setSaving(false);
    }
  }

  function row(name: RunLimitField) {
    const fieldError = localError(name) ?? remoteError(name);
    const spec = FIELD_SPECS[name];
    return (
      <div key={name} className="flex items-end gap-2">
        <Field
          className="flex-1"
          label={`${fieldLabel(name, t)} (${fieldUnit(name, t)})`}
          error={fieldError}
          hint={effectiveHint(run, name, t)}
        >
          <input
            id={`${idPrefix}-${name}`}
            className={inputClass}
            type="number"
            inputMode={spec.integer ? "numeric" : "decimal"}
            min={0}
            max={run.ceilings[name]}
            step={spec.integer ? 1 : "any"}
            value={draft[name] ?? ""}
            placeholder={t("Inherit")}
            onChange={(event) => {
              setDraft((current) => ({ ...current, [name]: event.target.value }));
              setNote(null);
              setError(null);
            }}
            disabled={saving}
          />
        </Field>
        {originalOf(run, scope, name) != null || isDirty(name) ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("Reset {{name}}", { name: fieldLabel(name, t) })}
            onClick={() => {
              setDraft((current) => ({ ...current, [name]: "" }));
              setNote(null);
            }}
            disabled={saving}
            icon={<RotateCcw aria-hidden className="h-3.5 w-3.5" />}
          >
            {t("Reset")}
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      {presentGroups.map((group) => (
        <div key={group.id}>
          <h4 className="mb-1 font-label text-size-compact text-foreground">
            {groupTitle(group.id, t)}
          </h4>
          <p className="mb-3 text-size-micro text-muted-foreground">{groupDescription(group.id, t)}</p>
          <div className="grid gap-4 sm:grid-cols-2">{group.fields.map(row)}</div>
        </div>
      ))}

      {scope === "user" && !run.user_applies ? (
        <InlineAlert tone="info" appearance="plain">
          {t(
            "Billable limits you set here apply only while your own key pays. Platform-key runs keep the workspace or default number.",
          )}
        </InlineAlert>
      ) : null}

      <div className={`flex flex-wrap items-center gap-3 px-4 py-3 ${subPanelClass}`}>
        <Button
          type="button"
          size="sm"
          onClick={() => void save()}
          disabled={!dirtyNames.length || invalid || saving}
          loading={saving}
        >
          {t("Save limits")}
        </Button>
        <p className="text-size-micro text-muted-foreground">{t("Takes effect on the next run.")}</p>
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
    </div>
  );
}

/** Read-only rendering of the effective run limits, each with its hint. */
export function RunLimitReadView({ run }: { run: AgentRunLimits }) {
  const { t } = useTranslation();
  const fields = RUN_LIMIT_FIELDS.filter((name) => isPresent(run, name));
  return (
    <dl className="grid gap-4 text-size-compact sm:grid-cols-2">
      {fields.map((name) => (
        <div key={name}>
          <dt className="text-size-micro text-muted-foreground">
            {fieldLabel(name, t)} ({fieldUnit(name, t)})
          </dt>
          <dd className="text-size-micro text-muted-foreground">{effectiveHint(run, name, t)}</dd>
        </div>
      ))}
    </dl>
  );
}
