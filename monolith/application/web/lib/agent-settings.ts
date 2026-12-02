import { PlatformApiError } from "@/shared/api/platform";
import { platformFetch } from "@/shared/api/platform";
import { parseAgentBackends, type AgentBackend } from "./agent-backends";

/**
 * Typed client for the tutor agent's BYOK settings.
 *
 * Contract: `docs/contracts/04-agent-settings-byok.md` on tutor-ai-agent's PR
 * (the platform's `/agent/*` routes; CSRF and the platform error envelope are
 * handled by `platformFetch`). Everything the screen knows about the shapes
 * lives here, so a contract change is a one-file edit.
 *
 * Nothing in this module may carry a key back into the page: the read model
 * exposes `configured` and `key_last4` only, and every write sends the key one
 * way.
 */

export type AgentKeySource = "user" | "workspace" | "platform" | "none" | null;

export type AgentPermissions = {
  can_edit_settings: boolean;
  can_write_workspace_key: boolean;
  /**
   * Platform-admin only. `PUT /agent/settings` is tenant-scoped, so a global
   * ceiling edit needs its own platform route; the screen shows it read-only.
   */
  can_edit_global?: boolean;
  /**
   * The Usage & limits page's role gates. An older server without them falls
   * back to `can_edit_settings` (own caps stay editable by everyone).
   */
  can_edit_own_caps?: boolean;
  can_edit_workspace_caps?: boolean;
  can_edit_member_caps?: boolean;
};

export type AgentProviderOption = {
  id: string;
  label: string;
  models: string[];
  /** The catalog endpoint, shown as the placeholder while the field is empty. */
  default_base_url?: string | null;
};

export type AgentLimitLayer = {
  daily_usd?: number | null;
  monthly_usd?: number | null;
  daily_tokens?: number | null;
  /** Where the effective value came from: env, tenant, default, user. */
  source?: string | null;
};

export type AgentLimits = {
  global?: AgentLimitLayer | null;
  tenant?: AgentLimitLayer | null;
  user?: AgentLimitLayer | null;
  /** Per-run limits; absent on a server from before they were configurable. */
  run?: AgentRunLimits | null;
  /**
   * The spend-limit layers the Usage & limits page serves. Absent on a server
   * from before the limits API, which is how the page knows the service is
   * not there yet. Contract: `docs/contracts/04-agent-settings-byok.md`
   * (`limits.spend` + `PATCH /agent/settings/limits`).
   */
  spend?: AgentSpendLimits | null;
};

/** One spend field's value; `null` (or absent) inherits the layer above. */
export type AgentSpendValues = {
  daily_usd?: number | null;
  monthly_usd?: number | null;
  daily_tokens?: number | null;
  monthly_tokens?: number | null;
};

export type AgentSpendLayer = AgentSpendValues & {
  /** Where the stored values came from: self, workspace, operator, default... */
  source?: string | null;
};

export type AgentSpendMember = {
  user_id: string;
  name: string;
  /** The member's own override; null fields (or null) inherit the default. */
  override?: AgentSpendValues | null;
  /** What actually binds for this member after inheritance. */
  effective: AgentSpendValues;
};

export type AgentSpendLimits = AgentSpendValues & {
  /** The signed-in member's own layer. */
  self: AgentSpendLayer;
  /** The workspace-wide layer. */
  workspace: AgentSpendLayer;
  /** The default every member without an override inherits. */
  member_default: AgentSpendLayer;
  /** The operator's hard ceiling; shown read-only, never writable here. */
  ceiling: AgentSpendLayer | null;
  members: AgentSpendMember[];
  /** What actually binds for the signed-in member, after inheritance. */
  effective: AgentSpendLayer;
  /**
   * False while saved caps are stored but not yet applied to turns (the
   * operator ceiling is what binds). True or absent once enforcement is live,
   * which retires the "not applied" copy.
   */
  enforced?: boolean | null;
};

/** Context and output size of the selected model, from its catalog entry. */
export type AgentModelLimits = {
  context_window?: number | null;
  max_output?: number | null;
};

export type AgentRunLimitKind = "chat" | "build";

export type AgentRunLimits = {
  resolved: Record<
    AgentRunLimitKind,
    { values: Record<string, number>; sources: Record<string, string> }
  >;
  kinds: Record<AgentRunLimitKind, string[]>;
  ceilings: Record<string, number>;
  /** Where each ceiling came from: "model", "deployment" or "platform". */
  ceiling_sources?: Record<string, string>;
  tenant: Record<string, number | null>;
  user: Record<string, number | null>;
  /** A billable personal value applies only while the caller's own key pays. */
  user_applies: boolean;
  daily_tasks: {
    value: number;
    source: string;
    ceiling: number;
    ceiling_source?: string;
    tenant: number | null;
    user: number | null;
  };
};

export type AgentPrices = {
  in_per_mtok: number | null;
  out_per_mtok: number | null;
  source: string | null;
};

/** Which layer supplied the resolved `base_url`. */
export type AgentBaseUrlSource = "user" | "workspace" | "env" | "none";

/**
 * The tutor's own-account backend choice (0.0.8). `provider` is the default: the
 * API provider path exactly as it was before backends existed. `cli` names a
 * detected tool and the model that tool itself reported — `model` is null when
 * the tool lists no models and the turn uses the tool's own model.
 */
export type TutorBackend =
  | { kind: "provider" }
  | { kind: "cli"; id: string; model: string | null };

export interface AgentSettings {
  configured: boolean;
  provider: string | null;
  model: string | null;
  /** The endpoint a turn would use, after user, workspace and environment. */
  base_url: string | null;
  /**
   * The override the provider form edits: the row `PUT /agent/settings` writes (the caller's
   * own row when they have one, else the workspace row). `null` when it inherits. Optional
   * because a server from before this field sent only `base_url`.
   */
  base_url_override?: string | null;
  base_url_source?: AgentBaseUrlSource | null;
  key_source: AgentKeySource;
  key_last4: string | null;
  key_updated_at: string | null;
  prices: AgentPrices | null;
  limits: AgentLimits;
  /** Context/output of the selected model from its catalog entry; absent when unknown. */
  model_limits?: AgentModelLimits | null;
  allow_platform_key: boolean;
  agent_enabled: boolean;
  /** Computed for the caller in the active tenant; the server still enforces it. */
  permissions?: AgentPermissions | null;
  /** The server's supported providers; empty means fall back to free text. */
  providers?: AgentProviderOption[] | null;
  /**
   * The tutor's own-account backend choice. Optional because a server from
   * before backends existed sends nothing; absent reads as the provider default.
   */
  tutor_backend?: TutorBackend | null;
}

/** What `PUT /agent/settings/key` returns: metadata only, never the key. */
export interface AgentKeyStatus {
  scope: AgentKeyScope;
  provider: string | null;
  last4: string | null;
  updated_at: string | null;
}

export type AgentKeyScope = "user" | "workspace";

export interface SaveKeyInput {
  scope: AgentKeyScope;
  provider: string;
  model: string | null;
  /**
   * Sent only when the user changed the Base URL field. The key route
   * revalidates every non-empty value (it has no "unchanged" shortcut), and a
   * blank value is ignored rather than cleared.
   */
  base_url?: string | null;
  api_key: string;
}

export interface TestConnectionInput {
  scope: AgentKeyScope;
  provider: string;
  model: string | null;
  base_url: string | null;
}

/** The route answers 200 for a failed key too; only transport failures throw. */
export interface TestConnectionResult {
  ok: boolean;
  latency_ms?: number | null;
  code?: string | null;
  reason?: string | null;
}

export interface AgentUsageWindow {
  usd: number;
  tokens: number;
  turns: number;
}

export interface AgentUsageCaps {
  user_daily_usd?: number | null;
  tenant_daily_usd?: number | null;
  global_daily_usd?: number | null;
  global_monthly_usd?: number | null;
}

export interface AgentUsage {
  timezone: string;
  today: AgentUsageWindow;
  month: AgentUsageWindow;
  caps: AgentUsageCaps;
  by_billing: { platform: number; byok: number };
}

/**
 * `PUT /agent/settings` body.
 *
 * Every field is optional on this side: the screen sends only what it changed.
 * The route validates a changed `base_url` against the SSRF rules (https only,
 * public addresses only), so a value that merely came from the environment is
 * never echoed back.
 */
export interface SaveSettingsInput {
  provider?: string;
  model?: string;
  /**
   * The tutor's own-account backend choice. `null` or `{kind:"provider"}` restores
   * the provider default; a `cli` choice is validated by the server against what
   * detection reports right now, so an unknown or unavailable tool is refused
   * with a field error the screen can show.
   */
  tutor_backend?: TutorBackend | null;
  /**
   * Only when the user changed the Base URL field: a string sets the override,
   * `null` clears it, and omitting it leaves the stored value alone. The server
   * ignores a value equal to what it already resolves, but the screen does not
   * rely on that.
   */
  base_url?: string | null;
  /**
   * The tenant daily caps, or the caller's own run limits and daily task cap. Any other layer
   * is refused (`details.fields = {"limits.global": "separate_route"}`).
   */
  limits?: {
    tenant?: AgentLimitLayer;
    run?: { tenant?: Record<string, number | null>; user?: Record<string, number | null> };
    daily_tasks?: { tenant?: number | null; user?: number | null };
  };
}

/**
 * `PATCH /agent/settings/limits` body: one scope per call, only the fields
 * that changed. `null` inherits the layer above and is how an override is
 * cleared; zero is rejected by the route and by the page's own validation.
 *
 * `scope: "member"` without `user_id` edits the member default; with
 * `user_id` it edits one member's override.
 *
 * `daily_tasks` is named as a dependency on the backend: the endpoint as
 * specced carries only USD/token caps, and tasks-per-day has to join it for
 * the Usage & limits page to save the field it renders.
 */
export interface SaveLimitsInput {
  scope: "self" | "workspace" | "member";
  user_id?: string;
  daily_usd?: number | null;
  monthly_usd?: number | null;
  daily_tokens?: number | null;
  monthly_tokens?: number | null;
  daily_tasks?: number | null;
}

export interface AgentSettingsApi {
  load(signal?: AbortSignal): Promise<AgentSettings>;
  saveSettings(input: SaveSettingsInput): Promise<AgentSettings>;
  /** `PATCH /agent/settings/limits` — one scope per call. */
  saveLimits(input: SaveLimitsInput): Promise<AgentSettings>;
  saveKey(input: SaveKeyInput): Promise<AgentKeyStatus>;
  removeKey(scope: AgentKeyScope): Promise<void>;
  testConnection(): Promise<TestConnectionResult>;
  loadUsage(timeZone: string, signal?: AbortSignal): Promise<AgentUsage>;
  /** The own-account tools detected on this computer and their native models. */
  loadBackends(signal?: AbortSignal): Promise<AgentBackend[]>;
  /**
   * This account's per-engine prefs (enable toggle, display name), keyed by
   * engine id; the API provider row is `"provider"`. A missing entry is the
   * defaults, and `provider_prefs` repeats it explicitly for the row the page
   * renders from `GET /agent/settings`.
   */
  loadBackendPrefs(signal?: AbortSignal): Promise<BackendPrefsPayload>;
  /** `PUT /agent/backends/{id}/prefs` — one engine's toggle and display name. */
  saveBackendPrefs(
    backendId: string,
    input: SaveBackendPrefsInput,
  ): Promise<SaveBackendPrefsResult>;
}

/** One engine's stored prefs. A missing row reads as `enabled: true`, unnamed. */
export interface BackendPrefs {
  enabled: boolean;
  display_name: string | null;
}

export interface BackendPrefsPayload {
  prefs: Record<string, BackendPrefs>;
  provider_prefs: BackendPrefs;
}

export interface SaveBackendPrefsInput {
  enabled?: boolean;
  /** `null` clears the name back to the detection label; absent leaves it. */
  display_name?: string | null;
}

export interface SaveBackendPrefsResult {
  prefs: BackendPrefs;
  /** The tutor's choice after the save: a disable that hit the active engine resets it. */
  tutor_backend: TutorBackend | null;
}

export const AGENT_SETTINGS_ENDPOINTS = {
  settings: "/agent/settings",
  limits: "/agent/settings/limits",
  key: "/agent/settings/key",
  test: "/agent/settings/test",
  usage: "/agent/usage",
  backends: "/agent/backends",
  backendsPrefs: "/agent/backends/prefs",
} as const;

/** The prefs write path for one engine id. */
export function backendPrefsEndpoint(backendId: string): string {
  return `/agent/backends/${encodeURIComponent(backendId)}/prefs`;
}

export function createAgentSettingsApi(): AgentSettingsApi {
  return {
    load(signal) {
      return platformFetch<AgentSettings>(AGENT_SETTINGS_ENDPOINTS.settings, {
        method: "GET",
        signal,
        cache: "no-store",
      });
    },
    saveSettings(input) {
      return platformFetch<AgentSettings>(AGENT_SETTINGS_ENDPOINTS.settings, {
        method: "PUT",
        body: input,
      });
    },
    saveLimits(input) {
      return platformFetch<AgentSettings>(AGENT_SETTINGS_ENDPOINTS.limits, {
        method: "PATCH",
        body: input,
      });
    },
    saveKey(input) {
      return platformFetch<AgentKeyStatus>(AGENT_SETTINGS_ENDPOINTS.key, {
        method: "PUT",
        body: input,
      });
    },
    async removeKey(scope) {
      const query = new URLSearchParams({ scope });
      await platformFetch<void>(`${AGENT_SETTINGS_ENDPOINTS.key}?${query}`, {
        method: "DELETE",
      });
    },
    testConnection() {
      // The contract defines no body: the server tests the credential that
      // resolves for this caller, so no key material is ever sent here.
      return platformFetch<TestConnectionResult>(AGENT_SETTINGS_ENDPOINTS.test, {
        method: "POST",
      });
    },
    loadUsage(timeZone, signal) {
      const query = new URLSearchParams({ tz: timeZone });
      return platformFetch<AgentUsage>(`${AGENT_SETTINGS_ENDPOINTS.usage}?${query}`, {
        method: "GET",
        signal,
        cache: "no-store",
      });
    },
    async loadBackends(signal) {
      const payload = await platformFetch<unknown>(AGENT_SETTINGS_ENDPOINTS.backends, {
        method: "GET",
        signal,
        cache: "no-store",
      });
      return parseAgentBackends(payload);
    },
    loadBackendPrefs(signal) {
      return platformFetch<BackendPrefsPayload>(
        AGENT_SETTINGS_ENDPOINTS.backendsPrefs,
        { method: "GET", signal, cache: "no-store" },
      );
    },
    saveBackendPrefs(backendId, input) {
      return platformFetch<SaveBackendPrefsResult>(
        backendPrefsEndpoint(backendId),
        { method: "PUT", body: input },
      );
    },
  };
}

export type AgentErrorKind =
  | "email_unverified"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "invalid"
  | "disabled"
  | "not_configured"
  | "key_unreadable"
  | "service_unavailable"
  | "unavailable"
  | "network"
  | "unknown";

function platformError(error: unknown): PlatformApiError | null {
  return error instanceof PlatformApiError ? error : null;
}

export function agentErrorKind(error: unknown): AgentErrorKind {
  const api = platformError(error);
  if (!api) return error instanceof Error ? "unknown" : "unknown";
  // A code names the cause; a status only names the family. `email_not_verified`
  // arrives as a 403, so the status branch below would report it as "you do not
  // have permission" and send the user looking for an administrator who does not
  // exist. The specific code has to be read before the status it shares.
  //
  // This is deliberately not a blanket "codes before statuses" reorder: platform
  // fetch synthesises `service_unavailable` when an error body is not JSON, so a
  // proxy's HTML 403 or 404 would then read as a server fault instead of the
  // refusal it is. Only codes that carry their own wording get to jump the queue.
  if (api.code === "email_not_verified") return "email_unverified";
  if (api.status === 401 || api.status === 403 || api.code === "forbidden") return "forbidden";
  if (api.status === 404 || api.code === "not_found") return "not_found";
  if (api.status === 429 || api.code === "rate_limited") return "rate_limited";
  if (api.status === 422 || api.code === "validation_error") return "invalid";
  // The rate-limit store being down says nothing about the provider: no request
  // was attempted, so it must not read as "the provider is not responding".
  if (api.code === "service_unavailable") return "service_unavailable";
  if (api.code === "provider_unavailable") {
    const reason = api.details?.reason;
    if (reason === "disabled") return "disabled";
    if (reason === "not_configured") return "not_configured";
    if (reason === "key_unreadable") return "key_unreadable";
    return "unavailable";
  }
  return "unknown";
}

/**
 * Error text for the screen, with the typed key stripped first.
 *
 * A validation error that echoes its input is exactly how a secret leaks back
 * out of the API, so the page removes the string it just sent before anyone can
 * read it. Provider SDK text is never repeated verbatim.
 */
export function agentErrorMessage(error: unknown, secret?: string): string {
  const kind = agentErrorKind(error);
  if (kind === "email_unverified")
    return "Verify your email to use the agent. Check your inbox for the link.";
  if (kind === "forbidden") return "You do not have permission to change this setting.";
  if (kind === "not_found") return "This setting is no longer available. Reload the page.";
  if (kind === "rate_limited")
    return "Too many connection tests. Wait a minute and try again.";
  if (kind === "disabled")
    return "The agent is switched off right now, so no provider call was made. It will work once an administrator turns it on.";
  if (kind === "not_configured") return "No provider key is configured yet.";
  if (kind === "key_unreadable")
    return "The saved key cannot be read on the server. Save it again.";
  if (kind === "unavailable") return "The provider is not responding. Try again shortly.";
  if (kind === "service_unavailable")
    return "The server could not run this request. Try again shortly.";
  if (kind === "invalid") {
    return redactSecret(validationMessage(error) ?? "Check the highlighted fields.", secret);
  }
  if (error instanceof Error && error.message) {
    return redactSecret(error.message, secret);
  }
  return "Something went wrong.";
}

/**
 * Why the server refused `base_url`, or `null` when the error is about
 * something else. The reason is the guard's own code (`private_address`,
 * `https_only`, ...); a refusal without one reads as "invalid". The screen turns
 * it into a sentence; the URL itself is never part of the answer.
 */
export function agentBaseUrlReason(error: unknown): string | null {
  const api = platformError(error);
  if (!api || agentErrorKind(error) !== "invalid") return null;
  const fields = api.details?.fields;
  if (!fields || typeof fields !== "object" || !("base_url" in fields)) return null;
  const reason = api.details?.reason;
  return typeof reason === "string" && reason ? reason : "invalid";
}

/** Field-level messages from `details.fields`, without echoing values. */
export function agentFieldErrors(error: unknown): Record<string, string> {
  const api = platformError(error);
  if (!api || agentErrorKind(error) !== "invalid") return {};
  const fields = api.details?.fields;
  if (!fields || typeof fields !== "object") return {};
  return Object.fromEntries(
    Object.entries(fields as Record<string, unknown>).map(([field, value]) => [
      field,
      typeof value === "string" ? value : "is invalid",
    ]),
  );
}

function validationMessage(error: unknown): string | null {
  const api = platformError(error);
  if (!api) return null;
  return api.message || null;
}

/** Remove any occurrence of the secret (and its long prefixes) from display text. */
export function redactSecret(text: string, secret?: string): string {
  const value = secret?.trim();
  if (!value || value.length < 8) return text;
  let result = text;
  for (let length = value.length; length >= Math.max(8, value.length - 8); length--) {
    result = result.split(value.slice(0, length)).join("••••");
  }
  return result;
}

/** The one catalog provider with no default endpoint: it cannot work without a Base URL. */
export const OPENAI_COMPATIBLE_PROVIDER = "openai-compatible";

/** Provider choices with model suggestions. Free text stays allowed for new models. */
export const AGENT_PROVIDERS: {
  id: string;
  label: string;
  keyHint: string;
  models: string[];
}[] = [
  {
    id: "openai",
    label: "OpenAI",
    keyHint: "Starts with sk-",
    models: ["gpt-4.1-mini", "gpt-4.1", "o4-mini"],
  },
  {
    id: "anthropic",
    label: "Anthropic",
    keyHint: "Starts with sk-ant-",
    models: ["claude-sonnet-4-5", "claude-haiku-4-5", "claude-opus-4-1"],
  },
  {
    id: "google",
    label: "Google Gemini",
    keyHint: "Google AI Studio key",
    models: ["gemini-2.5-flash", "gemini-2.5-pro"],
  },
  {
    id: OPENAI_COMPATIBLE_PROVIDER,
    label: "OpenAI-compatible endpoint",
    keyHint: "The key your endpoint expects",
    models: [],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    keyHint: "Starts with sk-or-",
    models: ["openrouter/auto", "anthropic/claude-sonnet-4.5"],
  },
  {
    id: "groq",
    label: "Groq",
    keyHint: "Groq console key",
    models: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"],
  },
  {
    id: "ollama",
    label: "Ollama (self-hosted)",
    keyHint: "Often empty for a local server",
    models: ["llama3.2", "qwen2.5"],
  },
];

export function providerLabel(id: string | null | undefined): string {
  if (!id) return "Not set";
  return AGENT_PROVIDERS.find(provider => provider.id === id)?.label ?? id;
}

export function providerModels(id: string | null | undefined): string[] {
  if (!id) return [];
  return AGENT_PROVIDERS.find(provider => provider.id === id)?.models ?? [];
}

export function providerKeyHint(id: string | null | undefined): string {
  if (!id) return "";
  return AGENT_PROVIDERS.find(provider => provider.id === id)?.keyHint ?? "";
}

export function formatUsd(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value < 1 ? 4 : 2,
  }).format(value);
}

export function formatCount(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat().format(value);
}

/**
 * Compact token sizes for a read-only line: 128000 → "128k", 8000 → "8k",
 * 1048576 → "1M". Anything under 1000 keeps its exact digits; a value is
 * never rounded into something the catalog does not say.
 */
export function formatCompactTokens(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value) || value <= 0) return "";
  const trim = (text: string) => text.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
  if (value >= 1_000_000) return `${trim(String(value / 1_000_000))}M`;
  if (value >= 1_000) return `${trim(String(value / 1_000))}k`;
  return String(value);
}

/** 0–1 ratio for a usage bar, or null when no cap applies. */
export function usageRatio(used: number | null | undefined, limit: number | null | undefined) {
  if (used == null || limit == null || limit <= 0) return null;
  return Math.max(0, Math.min(1, used / limit));
}

/** The effective daily USD cap the bar should be drawn against. */
export function effectiveDailyUsdCaps(caps: AgentUsageCaps | null | undefined) {
  if (!caps) return null;
  return caps.user_daily_usd ?? caps.tenant_daily_usd ?? caps.global_daily_usd ?? null;
}

export function clientTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
