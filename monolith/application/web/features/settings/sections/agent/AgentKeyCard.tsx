"use client";

import { useState } from "react";
import { CheckCircle2, Eye, EyeOff, KeyRound, PlugZap, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, ConfirmDialog, Field, InlineAlert } from "@/shared/ui";
import { inputClass } from "@/features/settings/components/shared";
import {
  agentErrorMessage,
  providerKeyHint,
  providerLabel,
  type AgentKeyStatus,
  type AgentSettingsApi,
} from "@/lib/agent-settings";

function mask(last4: string | null) {
  return `•••• •••• •••• ${last4 ?? "••••"}`;
}

function savedAt(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { dateStyle: "medium" });
}

/**
 * Write-only BYOK key field.
 *
 * The key exists in the DOM only while it is being typed. After a save the
 * input is unmounted and the screen keeps the last four characters, so a
 * reload, a screenshot or "view source" cannot show it again.
 */
export function AgentKeyCard({
  api,
  provider,
  model,
  keyStatus,
  disabled = false,
  onKeyChange,
}: {
  api: AgentSettingsApi;
  provider: string;
  model: string | null;
  keyStatus: AgentKeyStatus;
  disabled?: boolean;
  onKeyChange: (status: AgentKeyStatus) => void;
}) {
  const { t } = useTranslation();
  const configuredHere = keyStatus.configured && keyStatus.provider === provider;
  const [editing, setEditing] = useState(!configuredHere);
  const [value, setValue] = useState("");
  const [reveal, setReveal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<
    { ok: boolean; message: string } | null
  >(null);

  const trimmed = value.trim();
  const tooShort = trimmed.length > 0 && trimmed.length < 8;

  async function save() {
    if (!trimmed || tooShort) return;
    setSaving(true);
    setError(null);
    setNote(null);
    try {
      const status = await api.saveKey({ provider, model, api_key: trimmed });
      onKeyChange(status);
      setValue("");
      setReveal(false);
      setEditing(false);
      setNote(
        t("Key saved. It ends in {{last4}}.", { last4: status.last4 ?? "••••" }),
      );
    } catch (failure) {
      // `agentErrorMessage` strips the typed key before it can be rendered.
      setError(agentErrorMessage(failure, trimmed));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setRemoving(true);
    setError(null);
    try {
      await api.removeKey(provider);
      onKeyChange({ configured: false, last4: null, provider, updated_at: null });
      setEditing(true);
      setConfirmRemove(false);
      setNote(t("Key removed."));
    } catch (failure) {
      setError(agentErrorMessage(failure));
    } finally {
      setRemoving(false);
    }
  }

  async function test() {
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const result = await api.testConnection({
        provider,
        model,
        ...(trimmed ? { api_key: trimmed } : {}),
      });
      setTestResult({
        ok: result.ok,
        message: result.ok
          ? t("The provider answered. This key works.")
          : result.message || result.code || t("The provider refused this key."),
      });
    } catch (failure) {
      const kind = agentErrorMessage(failure, trimmed);
      setTestResult({ ok: false, message: kind });
    } finally {
      setTesting(false);
    }
  }

  const busy = saving || removing || testing || disabled;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <KeyRound aria-hidden className="h-4 w-4 text-muted-foreground" />
          <div className="min-w-0">
            <p className="text-sm font-label text-foreground">{t("API key")}</p>
            <p className="text-size-compact text-muted-foreground">
              {t("Stored encrypted and write-only: only the last four characters are ever shown.")}
            </p>
          </div>
        </div>
        <span
          className="rounded-full border border-border px-2.5 py-1 text-size-micro font-label text-muted-foreground"
          data-testid="key-state"
        >
          {configuredHere
            ? t("Saved for {{provider}}", { provider: providerLabel(provider) })
            : t("No key saved for {{provider}}", { provider: providerLabel(provider) })}
        </span>
      </div>

      {configuredHere && !editing ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border/60 bg-card px-4 py-3">
          <div className="min-w-0">
            <p className="font-mono text-size-compact tracking-wider text-foreground">
              {mask(keyStatus.last4)}
            </p>
            <p className="mt-1 text-size-micro text-muted-foreground">
              {keyStatus.updated_at
                ? t("Updated {{date}}", { date: savedAt(keyStatus.updated_at) })
                : t("Key saved")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled}
              onClick={() => {
                setEditing(true);
                setValue("");
                setNote(null);
              }}
            >
              {t("Replace key")}
            </Button>
            <Button
              variant="danger-soft"
              size="sm"
              icon={<Trash2 aria-hidden className="h-3.5 w-3.5" />}
              disabled={disabled}
              onClick={() => setConfirmRemove(true)}
            >
              {t("Remove key")}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Field
            label={t("Paste your {{provider}} key", { provider: providerLabel(provider) })}
            hint={providerKeyHint(provider)}
            error={tooShort ? t("That key looks too short. Check you copied all of it.") : undefined}
          >
            <input
              id="agent-api-key"
              className={inputClass}
              type={reveal ? "text" : "password"}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              autoComplete="new-password"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              disabled={busy}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              size="sm"
              disabled={!trimmed || tooShort || saving}
              loading={saving}
            >
              {t("Save key")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setReveal((current) => !current)}
              aria-pressed={reveal}
              icon={
                reveal ? (
                  <EyeOff aria-hidden className="h-3.5 w-3.5" />
                ) : (
                  <Eye aria-hidden className="h-3.5 w-3.5" />
                )
              }
            >
              {reveal ? t("Hide") : t("Show")}
            </Button>
            {configuredHere ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setEditing(false);
                  setValue("");
                  setReveal(false);
                  setError(null);
                }}
                disabled={saving}
              >
                {t("Cancel")}
              </Button>
            ) : null}
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-3 border-t border-[color-mix(in_srgb,var(--border)_50%,transparent)] pt-3">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void test()}
          disabled={busy || (!configuredHere && !trimmed)}
          loading={testing}
          icon={testing ? undefined : <PlugZap aria-hidden className="h-3.5 w-3.5" />}
        >
          {t("Test connection")}
        </Button>
        <p className="text-size-micro text-muted-foreground">
          {configuredHere
            ? t("Uses the saved key. Only a yes/no answer comes back.")
            : t("Uses the key above without saving it. Only a yes/no answer comes back.")}
        </p>
        {testResult ? (
          <div role="status" aria-live="polite" className="w-full">
            <InlineAlert
              appearance="plain"
              tone={testResult.ok ? "success" : "danger"}
            >
              {testResult.ok ? (
                <CheckCircle2 aria-hidden className="mr-1 inline h-3.5 w-3.5" />
              ) : null}
              {testResult.message}
            </InlineAlert>
          </div>
        ) : null}
      </div>

      {note ? (
        <InlineAlert tone="success" appearance="plain">
          {note}
        </InlineAlert>
      ) : null}
      {error ? (
        <InlineAlert tone="danger" appearance="plain">
          {error}
        </InlineAlert>
      ) : null}

      <ConfirmDialog
        open={confirmRemove}
        title={t("Remove this key?")}
        confirmLabel={t("Remove key")}
        tone="danger"
        busy={removing}
        onConfirm={() => void remove()}
        onCancel={() => setConfirmRemove(false)}
      >
        {t("Tasks will stop until you save a key again. The key itself cannot be recovered.")}
      </ConfirmDialog>
    </div>
  );
}
