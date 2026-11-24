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
  type AgentRunLimits,
  type AgentSettings,
  type AgentSettingsApi,
} from "@/lib/agent-settings";

type Translate = (key: string, options?: Record<string, unknown>) => string;

const RUN_FIELDS = [
  "max_output_tokens",
  "max_tool_calls",
  "seconds",
  "max_total_tokens",
] as const;
const INPUT_FIELDS = ["message_max_chars", "context_max_chars"] as const;
const FIELDS = [...RUN_FIELDS, ...INPUT_FIELDS] as const;
type FieldName = (typeof FIELDS)[number];
const DAILY = "daily_tasks";
type DraftName = FieldName | typeof DAILY;
type Draft = Record<string, string>;

/** Literal `t()` calls, so the i18n audit can see every sentence. */
function fieldLabel(name: FieldName, t: Translate): string {
  switch (name) {
    case "max_output_tokens":
      return t("Output tokens per call");
    case "max_tool_calls":
      return t("Tool calls per run");
    case "seconds":
      return t("Seconds per run");
    case "max_total_tokens":
      return t("Total tokens per run");
    case "message_max_chars":
      return t("Message length");
    case "context_max_chars":
      return t("Context size");
    default:
      return name;
  }
}

function fieldUnit(name: FieldName, t: Translate): string {
  switch (name) {
    case "max_tool_calls":
      return t("calls");
    case "seconds":
      return t("seconds");
    case "message_max_chars":
    case "context_max_chars":
      return t("characters");
    default:
      return t("tokens");
  }
}

function sourceLabel(source: string | null | undefined, t: Translate): string {
  if (source === "user") return t("Yours");
  if (source === "tenant") return t("Workspace");
  return t("Default");
}

function originalOf(run: AgentRunLimits, name: DraftName): number | null {
  return name === DAILY ? run.daily_tasks.user : (run.user[name] ?? null);
}

function initialDraft(run: AgentRunLimits): Draft {
  const draft: Draft = {};
  for (const name of FIELDS) draft[name] = originalOf(run, name)?.toString() ?? "";
  draft[DAILY] = originalOf(run, DAILY)?.toString() ?? "";
  return draft;
}

/** A whole number greater than zero, inside the rail. Reasons match the server's field errors. */
function parseNumber(
  raw: string,
  ceiling: number,
): { value: number | null; reason: "invalid" | "above_ceiling" | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null, reason: null };
  const parsed = Number(trimmed.replace(/[\s_,]/g, ""));
  if (!Number.isInteger(parsed) || parsed <= 0) return { value: null, reason: "invalid" };
  if (parsed > ceiling) return { value: parsed, reason: "above_ceiling" };
  return { value: parsed, reason: null };
}

/**
 * Per-run limits: what one turn may spend and how much it may read.
 *
 * The card edits the caller's own overrides (`limits.run.user.<field>` and
 * `limits.daily_tasks.user`); an empty field inherits the workspace or default
 * number. A billable personal value applies only while the caller's own key
 * pays, so the card says so instead of implying the number is always used.
 */
export function AgentRunLimitsCard({
  api,
  settings,
  onSaved,
}: {
  api: AgentSettingsApi;
  settings: AgentSettings;
  onSaved: (settings: AgentSettings) => void;
}) {
  const { t } = useTranslation();
  const run = settings.limits.run as AgentRunLimits;
  const [draft, setDraft] = useState<Draft>(() => initialDraft(run));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});

  function ceilingOf(name: DraftName): number {
    return name === DAILY ? run.daily_tasks.ceiling : (run.ceilings[name] ?? 0);
  }

  function isDirty(name: DraftName): boolean {
    return draft[name].trim() !== (originalOf(run, name)?.toString() ?? "");
  }

  function localError(name: DraftName): string | undefined {
    if (!isDirty(name)) return undefined;
    const { reason } = parseNumber(draft[name], ceilingOf(name));
    if (reason === "above_ceiling") {
      return t("Maximum is {{max}}.", { max: formatCount(ceilingOf(name)) });
    }
    if (reason === "invalid") return t("Enter a whole number greater than zero.");
    return undefined;
  }

  function remoteError(name: DraftName): string | undefined {
    const key = name === DAILY ? "limits.daily_tasks.user" : `limits.run.user.${name}`;
    const reason = serverErrors[key];
    if (!reason) return undefined;
    if (reason === "above_ceiling") {
      return t("Maximum is {{max}}.", { max: formatCount(ceilingOf(name)) });
    }
    if (reason === "must_be_positive") return t("Enter a whole number greater than zero.");
    return t("This limit is not valid.");
  }

  const dirtyNames = (Object.keys(draft) as DraftName[]).filter(isDirty);
  const invalid = dirtyNames.some((name) => localError(name) !== undefined);

  function effectiveHint(name: FieldName): string {
    const chat = run.resolved.chat.values[name];
    const build = run.resolved.build.values[name];
    const chatSource = sourceLabel(run.resolved.chat.sources[name], t);
    const buildSource = sourceLabel(run.resolved.build.sources[name], t);
    const max = formatCount(ceilingOf(name));
    if (chat === build && chatSource === buildSource) {
      return t("Now {{value}} ({{source}}). Max {{max}}.", {
        value: formatCount(chat),
        source: chatSource,
        max,
      });
    }
    return t("Now chat {{chat}} ({{chatSource}}), build {{build}} ({{buildSource}}). Max {{max}}.", {
      chat: formatCount(chat),
      chatSource,
      build: formatCount(build),
      buildSource,
      max,
    });
  }

  async function save() {
    if (!dirtyNames.length || invalid) return;
    setSaving(true);
    setError(null);
    setNote(null);
    setServerErrors({});
    try {
      const runUser: Record<string, number | null> = {};
      for (const name of FIELDS) {
        if (!isDirty(name)) continue;
        runUser[name] = parseNumber(draft[name], ceilingOf(name)).value;
      }
      const dailyDirty = isDirty(DAILY);
      const next = await api.saveSettings({
        limits: {
          ...(Object.keys(runUser).length ? { run: { user: runUser } } : {}),
          ...(dailyDirty
            ? { daily_tasks: { user: parseNumber(draft[DAILY], ceilingOf(DAILY)).value } }
            : {}),
        },
      });
      onSaved(next);
      if (next.limits.run) setDraft(initialDraft(next.limits.run));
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

  function row(name: FieldName) {
    const fieldError = localError(name) ?? remoteError(name);
    return (
      <div key={name} className="flex items-end gap-2">
        <Field
          className="flex-1"
          label={`${fieldLabel(name, t)} (${fieldUnit(name, t)})`}
          error={fieldError}
          hint={effectiveHint(name)}
        >
          <input
            id={`agent-run-limit-${name}`}
            className={inputClass}
            type="number"
            inputMode="numeric"
            min={1}
            max={ceilingOf(name)}
            step={1}
            value={draft[name]}
            placeholder={t("Inherit")}
            onChange={(event) => {
              setDraft((current) => ({ ...current, [name]: event.target.value }));
              setNote(null);
              setError(null);
            }}
            disabled={saving}
          />
        </Field>
        {originalOf(run, name) != null || isDirty(name) ? (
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

  const dailyError = localError(DAILY) ?? remoteError(DAILY);

  return (
    <div className="grid gap-5">
      <div>
        <h3 className="mb-1 font-label text-size-compact text-foreground">{t("Run")}</h3>
        <p className="mb-3 text-size-micro text-muted-foreground">
          {t("Each turn's budget: model output, tool calls, wall clock and total tokens.")}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">{RUN_FIELDS.map(row)}</div>
        {!run.user_applies ? (
          <InlineAlert tone="info" appearance="plain" className="mt-4">
            {t(
              "Billable limits you set here apply only while your own key pays. Platform-key runs keep the workspace or default number.",
            )}
          </InlineAlert>
        ) : null}
      </div>

      <div>
        <h3 className="mb-1 font-label text-size-compact text-foreground">{t("Input")}</h3>
        <p className="mb-3 text-size-micro text-muted-foreground">
          {t("How much text one request may carry, so a long paste cannot crowd out the answer.")}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">{INPUT_FIELDS.map(row)}</div>
      </div>

      <div>
        <h3 className="mb-1 font-label text-size-compact text-foreground">{t("Usage")}</h3>
        <p className="mb-3 text-size-micro text-muted-foreground">
          {t("How many tasks you may start in a day.")}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex items-end gap-2">
            <Field
              className="flex-1"
              label={`${t("Daily tasks")} (${t("tasks")})`}
              error={dailyError}
              hint={t("Now {{value}} ({{source}}). Max {{max}}.", {
                value: formatCount(run.daily_tasks.value),
                source: sourceLabel(run.daily_tasks.source, t),
                max: formatCount(run.daily_tasks.ceiling),
              })}
            >
              <input
                id="agent-run-limit-daily-tasks"
                className={inputClass}
                type="number"
                inputMode="numeric"
                min={1}
                max={run.daily_tasks.ceiling}
                step={1}
                value={draft[DAILY]}
                placeholder={t("Inherit")}
                onChange={(event) => {
                  setDraft((current) => ({ ...current, [DAILY]: event.target.value }));
                  setNote(null);
                  setError(null);
                }}
                disabled={saving}
              />
            </Field>
            {originalOf(run, DAILY) != null || isDirty(DAILY) ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t("Reset {{name}}", { name: t("Daily tasks") })}
                onClick={() => {
                  setDraft((current) => ({ ...current, [DAILY]: "" }));
                  setNote(null);
                }}
                disabled={saving}
                icon={<RotateCcw aria-hidden className="h-3.5 w-3.5" />}
              >
                {t("Reset")}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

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
        <p className="text-size-micro text-muted-foreground">
          {t("Takes effect on the next run.")}
        </p>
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
