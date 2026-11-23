import { isApiError } from "@/shared/api/errors";
import { requestJson, requestVoid } from "@/shared/api/client";

/**
 * Typed client for the tutor agent's BYOK settings.
 *
 * The backend owner (tutor-ai-agent) publishes these routes. Everything the
 * screen knows about their shapes lives in this module, so a contract change is
 * a one-file edit and no component ever builds a URL or reads a raw field.
 *
 * Nothing here may carry the key back into the page: the read model exposes
 * `configured` and `last4` only, and every write sends the key one way.
 */

export interface AgentKeyStatus {
  configured: boolean;
  /** Last four characters, for recognition only. */
  last4: string | null;
  provider: string | null;
  updated_at: string | null;
}

export interface AgentLimits {
  /** Admin-editable caps. `null` means "inherit the layer above". */
  daily_usd: number | null;
  daily_tokens: number | null;
  monthly_usd: number | null;
}

export interface AgentUsageToday {
  date: string;
  usd: number;
  tokens: number;
  turns: number;
}

export interface AgentSettings {
  /** False while the platform runs with the agent switched off. */
  agent_enabled: boolean;
  /** True when the viewer may edit limits in this tenant. */
  can_manage_limits: boolean;
  provider: string | null;
  model: string | null;
  key: AgentKeyStatus;
  limits: AgentLimits;
  usage_today: AgentUsageToday | null;
  /** Where the effective key comes from: the user, the workspace, or the platform. */
  key_source: "user" | "workspace" | "platform" | null;
}

export interface SaveKeyInput {
  provider: string;
  model: string | null;
  api_key: string;
}

export interface TestConnectionInput {
  provider: string;
  model: string | null;
  /** The key being typed. Omitted, the server tests the stored key. */
  api_key?: string;
}

export interface TestConnectionResult {
  ok: boolean;
  /** Non-secret code and message; never the key. */
  code?: string | null;
  message?: string | null;
}

export interface AgentSettingsApi {
  load(signal?: AbortSignal): Promise<AgentSettings>;
  saveSelection(input: { provider: string; model: string | null }): Promise<AgentSettings>;
  saveKey(input: SaveKeyInput): Promise<AgentKeyStatus>;
  removeKey(provider: string): Promise<void>;
  testConnection(input: TestConnectionInput): Promise<TestConnectionResult>;
  saveLimits(input: AgentLimits): Promise<AgentLimits>;
}

export const AGENT_SETTINGS_ENDPOINTS = {
  settings: "/api/agent/settings",
  key: "/api/agent/key",
  testConnection: "/api/agent/test-connection",
  limits: "/api/agent/limits",
} as const;

function json(body: unknown): RequestInit {
  return {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

export function createAgentSettingsApi(): AgentSettingsApi {
  return {
    load(signal) {
      return requestJson<AgentSettings>(AGENT_SETTINGS_ENDPOINTS.settings, {
        cache: "no-store",
        signal,
        scope: "settings",
      });
    },
    saveSelection(input) {
      return requestJson<AgentSettings>(AGENT_SETTINGS_ENDPOINTS.settings, {
        ...json(input),
        scope: "settings",
      });
    },
    saveKey(input) {
      // The screen renders only `configured`, `last4`, `provider` and
      // `updated_at`; any extra field in the response has nowhere to go.
      return requestJson<AgentKeyStatus>(AGENT_SETTINGS_ENDPOINTS.key, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
        scope: "settings",
      });
    },
    async removeKey(provider) {
      const query = new URLSearchParams({ provider });
      await requestVoid(`${AGENT_SETTINGS_ENDPOINTS.key}?${query}`, {
        method: "DELETE",
        scope: "settings",
      });
    },
    testConnection(input) {
      return requestJson<TestConnectionResult>(AGENT_SETTINGS_ENDPOINTS.testConnection, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
        scope: "settings",
      });
    },
    saveLimits(input) {
      return requestJson<AgentLimits>(AGENT_SETTINGS_ENDPOINTS.limits, {
        ...json(input),
        scope: "settings",
      });
    },
  };
}

export type AgentErrorKind =
  | "forbidden"
  | "rate_limited"
  | "invalid"
  | "unavailable"
  | "network"
  | "unknown";

export function agentErrorKind(error: unknown): AgentErrorKind {
  if (!isApiError(error)) return "unknown";
  if (error.status === 401 || error.status === 403) return "forbidden";
  if (error.status === 429) return "rate_limited";
  if (error.status === 400 || error.status === 409 || error.status === 422) return "invalid";
  if (error.status === 503) return "unavailable";
  if (error.code === "network_error" || error.code === "request_aborted") return "network";
  return "unknown";
}

/**
 * Error text for the screen, with the typed key stripped first.
 *
 * A validation error that echoes its input is exactly how a secret leaks back
 * out of the API, so the page removes the string it just sent before anyone can
 * read it. It also never repeats a provider SDK message verbatim.
 */
export function agentErrorMessage(error: unknown, secret?: string): string {
  const kind = agentErrorKind(error);
  if (kind === "forbidden") return "You do not have permission to change this setting.";
  if (kind === "rate_limited") return "Too many connection tests. Wait a minute and try again.";
  if (kind === "unavailable") return "The agent is not available right now. Try again later.";
  if (kind === "network") return "Could not reach the server. Check your connection and try again.";
  const message = error instanceof Error && error.message ? error.message : "Something went wrong.";
  return redactSecret(message, secret);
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

/** 0–1 ratio for a usage bar, or null when no cap applies. */
export function usageRatio(used: number | null | undefined, limit: number | null | undefined) {
  if (used == null || limit == null || limit <= 0) return null;
  return Math.max(0, Math.min(1, used / limit));
}
