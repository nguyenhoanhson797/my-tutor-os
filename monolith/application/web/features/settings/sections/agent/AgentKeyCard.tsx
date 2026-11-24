"use client";

import { useState } from "react";
import { Eye, EyeOff, KeyRound, PlugZap, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, ConfirmDialog, Field, InlineAlert } from "@/shared/ui";
import { inputClass, subPanelClass } from "@/features/settings/components/shared";
import { baseUrlMessage } from "./baseUrlMessage";
import {
  agentBaseUrlReason,
  agentErrorMessage,
  agentFieldErrors,
  providerKeyHint,
  providerLabel,
  redactSecret,
  type AgentKeySource,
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
 * A failed test is one state. The contract's reasons (`invalid_key`,
 * `model_not_found`, `timeout`, `request_failed`, `provider_error`,
 * `unsafe_endpoint`) are for logs; none is shown as its own sentence, so a
 * transport or safety failure cannot be misreported as a rejected key.
 */
function testFailureMessage(t: (key: string) => string): string {
  return t("The test did not pass. Check the provider, model and key, then try again.");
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
  baseUrl = null,
  needsBaseUrl = false,
  canEdit = false,
  keyStatus,
  configured,
  keySource,
  agentEnabled,
  disabled = false,
  onKeyChange,
  onRefresh,
}: {
  api: AgentSettingsApi;
  provider: string;
  model: string | null;
  /**
   * The endpoint the user typed in the provider form and has not saved yet, so
   * key and endpoint land together. `null` sends nothing: the key route
   * revalidates every value it gets and ignores a blank one.
   */
  baseUrl?: string | null;
  /**
   * True when the provider has no endpoint of its own and none is inherited
   * from the workspace or the environment, so the key route would store a key
   * that cannot be used.
   */
  needsBaseUrl?: boolean;
  /** Whether this caller can fix the Base URL on this screen. */
  canEdit?: boolean;
  /** Metadata only: the contract never returns the key. */
  keyStatus: AgentKeyStatus;
  configured: boolean;
  keySource: AgentKeySource;
  /** While the agent is off the test route refuses, so the button waits. */
  agentEnabled: boolean;
  disabled?: boolean;
  /** `null` means the caller's key was deleted. */
  onKeyChange: (status: AgentKeyStatus | null) => void;
  onRefresh?: () => void;
}) {
  const { t } = useTranslation();
  // No provider chosen yet: naming "Not set" in the copy would read as a
  // provider the caller picked, so the field stays neutral until one is.
  const named = provider.trim().length > 0;
  const personalSaved = configured && keySource === "user";
  const otherSource = !personalSaved && configured ? keySource : null;
  const [editing, setEditing] = useState(!personalSaved);
  const [value, setValue] = useState("");
  const [reveal, setReveal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [note, setNote] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const trimmed = value.trim();
  const tooShort = trimmed.length > 0 && trimmed.length < 8;
  const busy = saving || removing || testing || disabled;
  const canTest = agentEnabled && configured && !busy;

  async function save() {
    if (!trimmed || tooShort || needsBaseUrl) return;
    setSaving(true);
    setError(null);
    setFieldErrors({});
    setNote(null);
    try {
      const status = await api.saveKey({
        scope: "user",
        provider,
        model,
        ...(baseUrl ? { base_url: baseUrl } : {}),
        api_key: trimmed,
      });
      onKeyChange(status);
      onRefresh?.();
      setValue("");
      setReveal(false);
      setEditing(false);
      setNote(t("Key saved. It ends in {{last4}}.", { last4: status.last4 ?? "••••" }));
    } catch (failure) {
      // `agentErrorMessage` strips the typed key before it can be rendered. A
      // refused endpoint is not a refused key, so the key survives for a retry;
      // any other failure clears it so it never survives to the next paint.
      const urlReason = agentBaseUrlReason(failure);
      setError(urlReason ? baseUrlMessage(t, urlReason) : agentErrorMessage(failure, trimmed));
      setFieldErrors(
        Object.fromEntries(
          Object.entries(agentFieldErrors(failure)).map(([field, message]) => [
            field,
            redactSecret(message, trimmed),
          ]),
        ),
      );
      if (!urlReason) {
        setValue("");
        setReveal(false);
      }
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setRemoving(true);
    setError(null);
    try {
      await api.removeKey("user");
      onKeyChange(null);
      onRefresh?.();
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
      // The contract has no "test this unsaved key" body: the server tests the
      // key that resolves for this turn, so the typed key is never sent here.
      const result = await api.testConnection();
      setTestResult({
        ok: result.ok,
        message: result.ok
          ? t("The provider answered in {{ms}} ms. This key works.", {
              ms: result.latency_ms ?? "—",
            })
          : testFailureMessage(t),
      });
    } catch (failure) {
      setTestResult({ ok: false, message: agentErrorMessage(failure, trimmed) });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <KeyRound aria-hidden className="h-4 w-4 text-muted-foreground" />
          <div className="min-w-0">
            <p className="text-size-sm font-label text-foreground">{t("API key")}</p>
            <p className="text-size-compact text-muted-foreground">
              {t(
                "Stored encrypted and write-only: only the last four characters are ever shown.",
              )}
            </p>
          </div>
        </div>
        <span
          className="rounded-full border border-border px-2.5 py-1 text-size-micro font-label text-muted-foreground"
          data-testid="key-state"
        >
          {personalSaved
            ? t("Saved for {{provider}}", { provider: providerLabel(provider) })
            : named
              ? t("No key saved for {{provider}}", { provider: providerLabel(provider) })
              : t("No key saved yet")}
        </span>
      </div>

      {otherSource ? (
        <InlineAlert tone="info">
          {otherSource === "workspace"
            ? t("A workspace key is answering right now. Saving your own replaces it for your turns.")
            : t("The platform key is answering right now. Your own key takes over for your turns.")}
        </InlineAlert>
      ) : null}

      {personalSaved && !editing ? (
        <div className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${subPanelClass}`}>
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
            label={
              named
                ? t("Paste your {{provider}} key", { provider: providerLabel(provider) })
                : t("Paste your API key")
            }
            hint={providerKeyHint(provider)}
            error={
              fieldErrors.api_key
                ? fieldErrors.api_key
                : tooShort
                  ? t("That key looks too short. Check you copied all of it.")
                  : undefined
            }
          >
            <input
              id="agent-api-key"
              className={inputClass}
              type={reveal ? "text" : "password"}
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                if (fieldErrors.api_key) setFieldErrors({});
              }}
              autoComplete="new-password"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              disabled={busy}
            />
          </Field>
          {needsBaseUrl ? (
            <p className="text-size-compact text-muted-foreground" role="status">
              {canEdit
                ? t("Enter the Base URL above before saving a key.")
                : t(
                    "A workspace administrator has to set the Base URL before a key can be saved.",
                  )}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              size="sm"
              disabled={!trimmed || tooShort || saving || needsBaseUrl}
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
              {reveal ? t("Hide key") : t("Show key")}
            </Button>
            {personalSaved ? (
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
          disabled={!canTest}
          loading={testing}
          icon={testing ? undefined : <PlugZap aria-hidden className="h-3.5 w-3.5" />}
        >
          {t("Test connection")}
        </Button>
        <p className="text-size-micro text-muted-foreground">
          {!agentEnabled
            ? t("An administrator has to turn the agent on before a key can be tested.")
            : configured
              ? t("Uses the resolved key. Only a yes/no answer comes back.")
              : t("Save a key before testing the connection.")}
        </p>
        {testResult ? (
          <InlineAlert
            appearance="plain"
            tone={testResult.ok ? "success" : "danger"}
            role={testResult.ok ? "status" : "alert"}
            className="w-full"
          >
            {testResult.message}
          </InlineAlert>
        ) : null}
      </div>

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

      <ConfirmDialog
        open={confirmRemove}
        title={t("Remove this key?")}
        confirmLabel={t("Remove key")}
        tone="danger"
        busy={removing}
        onConfirm={() => void remove()}
        onCancel={() => setConfirmRemove(false)}
      >
        {t(
          "Your own key is deleted. If no workspace or platform key is available, turns stop until you save one. The key itself cannot be recovered.",
        )}
      </ConfirmDialog>
    </div>
  );
}
