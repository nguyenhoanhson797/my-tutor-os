"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Eye, EyeOff } from "lucide-react";

import {
  Button,
  Callout,
  ConfirmDialog,
  Field,
  IconButton,
  Skeleton,
  cn,
} from "@/shared/ui";
import { PlatformApiError } from "@/shared/api/platform";
import {
  SettingSection,
  SettingsPageHeader,
  inputClass,
  selectClass,
} from "@/features/settings/components/shared";
import {
  deleteAgentKey,
  fetchAgentSettings,
  fetchAgentUsage,
  isAgentDisabled,
  saveAgentKey,
  saveAgentSettings,
  testAgentConnection,
  type AgentSettingsView,
  type AgentUsageView,
  type TestResult,
} from "../agent/api";

/**
 * Provider ids the backend resolves through `init_chat_model`. Suggestions
 * only: the field is free text so a new provider needs no web deploy. The
 * contract does not publish a catalog yet.
 */
const PROVIDER_SUGGESTIONS: { id: string; label: string; models: string[] }[] = [
  { id: "openai", label: "OpenAI", models: ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini", "o4-mini"] },
  { id: "anthropic", label: "Anthropic", models: ["claude-sonnet-4-5", "claude-haiku-4-5"] },
  { id: "google_genai", label: "Google", models: ["gemini-2.5-flash", "gemini-2.5-pro"] },
  { id: "mistralai", label: "Mistral", models: ["mistral-large-latest", "mistral-small-latest"] },
  { id: "groq", label: "Groq", models: ["llama-3.3-70b-versatile"] },
  { id: "openrouter", label: "OpenRouter", models: [] },
  { id: "azure_openai", label: "Azure OpenAI", models: [] },
  { id: "ollama", label: "Ollama", models: [] },
];

type Notice = { tone: "ok" | "error"; text: string } | null;

function failureText(cause: unknown, fallback: string): string {
  if (cause instanceof PlatformApiError) return cause.message || fallback;
  if (cause instanceof Error && cause.message) return cause.message;
  return fallback;
}

function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `$${value.toFixed(value < 1 ? 4 : 2)}`;
}

function formatCount(value: number): string {
  return new Intl.NumberFormat().format(value);
}

function formatDate(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString();
}

/** Empty means "unset"; the server inherits the layer below. */
function parseCap(raw: string): number | null | "invalid" {
  const value = raw.trim();
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return "invalid";
  return parsed;
}

export default function AgentSettingsSection() {
  const { t } = useTranslation();

  const [view, setView] = useState<AgentSettingsView | null>(null);
  const [usage, setUsage] = useState<AgentUsageView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState<Notice>(null);

  const [keyDraft, setKeyDraft] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyNotice, setKeyNotice] = useState<Notice>(null);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const [dailyUsd, setDailyUsd] = useState("");
  const [monthlyUsd, setMonthlyUsd] = useState("");
  const [limitsBusy, setLimitsBusy] = useState(false);
  const [limitsNotice, setLimitsNotice] = useState<Notice>(null);

  const applyView = useCallback((next: AgentSettingsView) => {
    setView(next);
    setProvider(next.provider ?? "");
    setModel(next.model ?? "");
    setBaseUrl(next.base_url ?? "");
    setDailyUsd(next.limits.tenant.daily_usd === null ? "" : String(next.limits.tenant.daily_usd));
    setMonthlyUsd(
      next.limits.tenant.monthly_usd === null || next.limits.tenant.monthly_usd === undefined
        ? ""
        : String(next.limits.tenant.monthly_usd),
    );
  }, []);

  const timezone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);

  const load = useCallback(
    () =>
      Promise.all([fetchAgentSettings(), fetchAgentUsage(timezone)])
        .then(([settings, usageView]) => {
          applyView(settings);
          setUsage(usageView);
        })
        .catch(cause =>
          setLoadError(failureText(cause, t("Could not load the agent settings"))),
        )
        .finally(() => setLoading(false)),
    [applyView, t, timezone],
  );

  useEffect(() => {
    void load();
  }, [load]);

  function retry() {
    setLoadError(null);
    setLoading(true);
    void load();
  }

  /** A refused write while the agent is off is a known state, not a failure. */
  function writeFailure(cause: unknown, fallback: string): Notice {
    if (isAgentDisabled(cause)) {
      return { tone: "error", text: t("The agent is off, so nothing was saved. It will save once an administrator turns the agent on.") };
    }
    return { tone: "error", text: failureText(cause, fallback) };
  }

  async function submitSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!provider.trim() || !model.trim()) return;
    setSettingsBusy(true);
    setSettingsNotice(null);
    try {
      const next = await saveAgentSettings({
        provider: provider.trim(),
        model: model.trim(),
        base_url: baseUrl.trim() || null,
      });
      applyView(next);
      setSettingsNotice({ tone: "ok", text: t("Provider and model saved.") });
    } catch (cause) {
      setSettingsNotice(writeFailure(cause, t("The provider and model could not be saved.")));
    } finally {
      setSettingsBusy(false);
    }
  }

  async function submitKey(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = keyDraft.trim();
    // The value never stays in React state after the attempt: success or
    // failure, the field is cleared before the next paint.
    setKeyDraft("");
    setShowKey(false);
    if (!provider.trim() || value.length < 8) {
      setKeyNotice({
        tone: "error",
        text: t("That key looks too short. Check you copied all of it."),
      });
      return;
    }
    setKeyBusy(true);
    setKeyNotice(null);
    setTestResult(null);
    try {
      const metadata = await saveAgentKey({
        scope: "user",
        provider: provider.trim(),
        model: model.trim() || null,
        baseUrl: baseUrl.trim() || null,
        apiKey: value,
      });
      setView(current =>
        current
          ? {
              ...current,
              configured: true,
              key_source: metadata.scope,
              key_last4: metadata.last4,
              key_updated_at: metadata.updated_at,
              provider: metadata.provider ?? current.provider,
            }
          : current,
      );
      setKeyNotice({
        tone: "ok",
        text: t("Key saved. It ends in {{last4}}.", { last4: metadata.last4 }),
      });
    } catch (cause) {
      setKeyNotice(writeFailure(cause, t("The key could not be saved.")));
    } finally {
      setKeyBusy(false);
    }
  }

  async function runTest() {
    setKeyBusy(true);
    setKeyNotice(null);
    setTestResult(null);
    try {
      setTestResult(await testAgentConnection());
    } catch (cause) {
      setTestResult({
        ok: false,
        code: "request_failed",
        reason: failureText(cause, t("The connection test could not run.")),
      });
    } finally {
      setKeyBusy(false);
    }
  }

  async function removeKey() {
    setKeyBusy(true);
    setKeyNotice(null);
    try {
      await deleteAgentKey("user");
      setConfirmRemove(false);
      setTestResult(null);
      setKeyNotice({ tone: "ok", text: t("Key removed.") });
      await load();
    } catch (cause) {
      setConfirmRemove(false);
      setKeyNotice(writeFailure(cause, t("The key could not be removed.")));
    } finally {
      setKeyBusy(false);
    }
  }

  async function submitLimits(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const daily = parseCap(dailyUsd);
    const monthly = parseCap(monthlyUsd);
    if (daily === "invalid" || monthly === "invalid") {
      setLimitsNotice({
        tone: "error",
        text: t("Enter a number greater than zero, or leave it empty to inherit."),
      });
      return;
    }
    setLimitsBusy(true);
    setLimitsNotice(null);
    try {
      const next = await saveAgentSettings({
        provider: (view?.provider ?? provider).trim(),
        model: (view?.model ?? model).trim(),
        base_url: view?.base_url ?? null,
        limits: { daily_usd: daily, monthly_usd: monthly },
      });
      applyView(next);
      setLimitsNotice({
        tone: "ok",
        text: t("Caps saved. Usage already counted is not reset."),
      });
    } catch (cause) {
      setLimitsNotice(writeFailure(cause, t("The caps could not be saved.")));
    } finally {
      setLimitsBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (loadError || !view) {
    return (
      <div className="space-y-4">
        <SettingsPageHeader
          title={t("AI agent")}
          description={t("Choose the model the tutor uses, connect your own provider key, and watch what it spends.")}
        />
        <Callout tone="danger" title={t("Could not load the agent settings")}>
          <p>{loadError ?? t("The server returned no settings.")}</p>
          <Button size="sm" className="mt-3" onClick={retry}>
            {t("Retry")}
          </Button>
        </Callout>
      </div>
    );
  }

  const providerModels =
    PROVIDER_SUGGESTIONS.find(option => option.id === provider.trim())?.models ?? [];
  const canEditSettings = view.permissions?.can_edit_settings ?? false;

  return (
    <div>
      <SettingsPageHeader
        title={t("AI agent")}
        description={t("Choose the model the tutor uses, connect your own provider key, and watch what it spends.")}
      />

      {view.agent_enabled ? null : (
        <Callout tone="warning" title={t("The agent is switched off right now")} className="mb-8">
          {t("You can save a provider, model and key now. The tutor will not call it until an administrator turns the agent on.")}
        </Callout>
      )}

      <SettingSection
        title={t("Provider and model")}
        description={t("The model that answers the tutor's turns and tool calls.")}
      >
        <form onSubmit={event => void submitSettings(event)} className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t("Provider")}
            hint={t("Choose where the model is hosted.")}
          >
            <input
              className={inputClass}
              value={provider}
              onChange={event => setProvider(event.target.value)}
              list="agent-provider-suggestions"
              placeholder={t("e.g. openai")}
              required
              disabled={settingsBusy}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          <datalist id="agent-provider-suggestions">
            {PROVIDER_SUGGESTIONS.map(option => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </datalist>

          <Field
            label={t("Model")}
            hint={
              providerModels.length > 0
                ? t("Pick a suggestion or type a model name your account can use.")
                : t("Type the model name exactly as the provider writes it.")
            }
          >
            <input
              className={inputClass}
              value={model}
              onChange={event => setModel(event.target.value)}
              placeholder={t("e.g. gpt-4.1-mini")}
              list={providerModels.length > 0 ? "agent-model-suggestions" : undefined}
              required
              disabled={settingsBusy}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          {providerModels.length > 0 ? (
            <datalist id="agent-model-suggestions">
              {providerModels.map(id => (
                <option key={id} value={id} />
              ))}
            </datalist>
          ) : null}

          <Field
            label={t("Base URL")}
            hint={t("Optional. Only for a self-hosted or gateway endpoint.")}
            className="sm:col-span-2"
          >
            <input
              className={inputClass}
              value={baseUrl}
              onChange={event => setBaseUrl(event.target.value)}
              inputMode="url"
              disabled={settingsBusy}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>

          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <Button
              type="primary"
              htmlType="submit"
              disabled={settingsBusy || !canEditSettings || !provider.trim() || !model.trim()}
            >
              {t("Save provider and model")}
            </Button>
            {!canEditSettings ? (
              <p className="text-sm text-muted-foreground">
                {t("Only an administrator can change the provider and model for this workspace.")}
              </p>
            ) : null}
            {settingsNotice ? (
              <p
                role={settingsNotice.tone === "error" ? "alert" : "status"}
                className={
                  settingsNotice.tone === "error"
                    ? "text-sm text-destructive"
                    : "text-sm text-success"
                }
              >
                {settingsNotice.text}
              </p>
            ) : null}
          </div>
        </form>

        <p className="mt-3 text-xs text-muted-foreground">
          {view.prices.in_per_mtok === null || view.prices.out_per_mtok === null
            ? t("No price is known for this model, so a spend cap refuses turns until it is added to the price table.")
            : t("Price: {{input}} per million input tokens, {{output}} per million output tokens.", {
                input: formatUsd(view.prices.in_per_mtok),
                output: formatUsd(view.prices.out_per_mtok),
              })}
        </p>
        {view.prices.source !== "table" ? (
          <p className="mt-1 text-xs text-warning">
            {t("This price comes from the fallback table, not a configured entry. Treat spend as approximate.")}
          </p>
        ) : null}
      </SettingSection>

      <SettingSection
        title={t("Your provider key")}
        description={t("Keys are billed by the provider you choose. The tutor only uses the one saved here.")}
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {t("Stored encrypted and write-only: only the last four characters are ever shown.")}
          </p>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="inline-flex items-center gap-2">
              <span
                aria-hidden
                className={
                  view.configured
                    ? "inline-block size-2 rounded-full bg-success"
                    : "inline-block size-2 rounded-full bg-border"
                }
              />
              {view.key_source === "user"
                ? t("Key saved")
                : view.key_source === "workspace"
                  ? t("The workspace key is answering turns.")
                  : view.key_source === "platform"
                    ? t("A platform key is answering turns until you save your own.")
                    : t("No key saved for {{provider}}", { provider: provider || t("this provider") })}
            </span>
            {view.key_last4 ? (
              <span className="font-mono text-muted-foreground">••••{view.key_last4}</span>
            ) : null}
            {view.key_updated_at ? (
              <span className="text-muted-foreground">
                {t("Updated {{date}}", { date: formatDate(view.key_updated_at) })}
              </span>
            ) : null}
          </div>

          <form onSubmit={event => void submitKey(event)} className="space-y-3">
            <div className="grid gap-2">
              <label htmlFor="agent-provider-key" className="text-size-sm font-label text-foreground">
                {t("Paste your {{provider}} key", { provider: provider || t("provider") })}
              </label>
              <div className="relative">
                <input
                  id="agent-provider-key"
                  className={cn(inputClass, "pe-12")}
                  type={showKey ? "text" : "password"}
                  value={keyDraft}
                  onChange={event => setKeyDraft(event.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={keyBusy}
                  aria-describedby="agent-provider-key-hint"
                />
                <IconButton
                  type="button"
                  label={showKey ? t("Hide the key") : t("Show the key as you type")}
                  icon={showKey ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
                  aria-pressed={showKey}
                  className="absolute end-1 top-1/2 -translate-y-1/2"
                  onClick={() => setShowKey(value => !value)}
                />
              </div>
              <p id="agent-provider-key-hint" className="text-xs text-muted-foreground">
                {t("Never leaves this server after you save it.")}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="primary"
                htmlType="submit"
                disabled={keyBusy || !keyDraft.trim() || !provider.trim()}
              >
                {view.key_source === "user" ? t("Replace key") : t("Save key")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={keyBusy || !view.configured}
                onClick={() => void runTest()}
              >
                {t("Test connection")}
              </Button>
              {view.key_source === "user" ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={keyBusy}
                  onClick={() => setConfirmRemove(true)}
                >
                  {t("Remove key")}
                </Button>
              ) : null}
            </div>

            <p className="text-xs text-muted-foreground">
              {t("Uses the saved key. Only a yes/no answer comes back.")}
            </p>

            {keyNotice ? (
              <p
                role={keyNotice.tone === "error" ? "alert" : "status"}
                className={
                  keyNotice.tone === "error" ? "text-sm text-destructive" : "text-sm text-success"
                }
              >
                {keyNotice.text}
              </p>
            ) : null}

            {testResult ? (
              <p
                role="status"
                aria-live="polite"
                className={testResult.ok ? "text-sm text-success" : "text-sm text-destructive"}
              >
                {testResult.ok
                  ? t("The provider answered. This key works.")
                  : t("The provider refused this key.")}
                {!testResult.ok && testResult.reason ? ` ${testResult.reason}` : ""}
              </p>
            ) : null}
          </form>
        </div>
      </SettingSection>

      {usage ? <UsageSection usage={usage} /> : null}

      <SettingSection
        title={t("Spend limits")}
        description={t("Caps for everyone in this workspace. Only administrators can change them.")}
      >
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <LimitCard
            label={t("Global ceiling")}
            detail={t("Set by the operator in the environment.")}
            value={formatUsd(view.limits.global.daily_usd)}
            secondary={
              view.limits.global.monthly_usd !== null && view.limits.global.monthly_usd !== undefined
                ? `${formatUsd(view.limits.global.monthly_usd)} / ${t("month")}`
                : undefined
            }
          />
          <LimitCard
            label={t("Workspace cap")}
            detail={t("Applies to every member of this workspace.")}
            value={formatUsd(view.limits.tenant.daily_usd)}
            secondary={
              view.limits.tenant.monthly_usd !== null && view.limits.tenant.monthly_usd !== undefined
                ? `${formatUsd(view.limits.tenant.monthly_usd)} / ${t("month")}`
                : undefined
            }
          />
          <LimitCard
            label={t("Your cap")}
            detail={t("Daily spend and tokens for your own turns.")}
            value={formatUsd(view.limits.user.daily_usd)}
            secondary={
              view.limits.user.daily_tokens !== null && view.limits.user.daily_tokens !== undefined
                ? `${formatCount(view.limits.user.daily_tokens)} ${t("tokens")}`
                : undefined
            }
          />
        </div>

        {canEditSettings ? (
          <form onSubmit={event => void submitLimits(event)} className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t("Caps apply to this tenant. Leave a field empty to inherit the platform value; a cap of zero is not allowed.")}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("Daily spend (USD)")} hint={t("Resets at midnight, local time.")}>
                <input
                  className={inputClass}
                  value={dailyUsd}
                  onChange={event => setDailyUsd(event.target.value)}
                  inputMode="decimal"
                  placeholder={t("Inherit")}
                  disabled={limitsBusy}
                />
              </Field>
              <Field label={t("Monthly spend (USD)")} hint={t("Calendar month, local time.")}>
                <input
                  className={inputClass}
                  value={monthlyUsd}
                  onChange={event => setMonthlyUsd(event.target.value)}
                  inputMode="decimal"
                  placeholder={t("Inherit")}
                  disabled={limitsBusy}
                />
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="primary" htmlType="submit" disabled={limitsBusy}>
                {t("Save caps")}
              </Button>
              {limitsNotice ? (
                <p
                  role={limitsNotice.tone === "error" ? "alert" : "status"}
                  className={
                    limitsNotice.tone === "error"
                      ? "text-sm text-destructive"
                      : "text-sm text-success"
                  }
                >
                  {limitsNotice.text}
                </p>
              ) : null}
            </div>
          </form>
        ) : null}
      </SettingSection>

      <ConfirmDialog
        open={confirmRemove}
        title={t("Remove this key?")}
        confirmLabel={t("Remove key")}
        tone="danger"
        busy={keyBusy}
        onConfirm={() => void removeKey()}
        onCancel={() => setConfirmRemove(false)}
      >
        {t("Tasks will stop until you save a key again. The key itself cannot be recovered.")}
      </ConfirmDialog>
    </div>
  );
}

function UsageSection({ usage }: { usage: AgentUsageView }) {
  const { t } = useTranslation();
  const empty = usage.today.turns === 0;
  return (
    <SettingSection
      title={t("Usage today")}
      description={t("What the tutor has spent for you since midnight.")}
    >
      {empty ? (
        <p className="text-sm text-muted-foreground">{t("No usage recorded yet today.")}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={t("Spend today")} value={formatUsd(usage.today.usd)} />
          <Stat label={t("Tokens today")} value={formatCount(usage.today.tokens)} />
          <Stat label={t("Turns today")} value={formatCount(usage.today.turns)} />
          <Stat label={t("Daily spend cap")} value={formatUsd(usage.caps.user_daily_usd)} />
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        {t("Counted for {{date}}. Reset happens at midnight, local time.", {
          date: usage.today.usd === undefined ? "" : usage.timezone,
        })}
      </p>
    </SettingSection>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-control border border-border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg font-strong text-foreground">{value}</p>
    </div>
  );
}

function LimitCard({
  label,
  detail,
  value,
  secondary,
}: {
  label: string;
  detail: string;
  value: string;
  secondary?: string;
}) {
  return (
    <div className="rounded-control border border-border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg font-strong text-foreground">{value}</p>
      {secondary ? <p className="text-xs text-muted-foreground">{secondary}</p> : null}
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}
