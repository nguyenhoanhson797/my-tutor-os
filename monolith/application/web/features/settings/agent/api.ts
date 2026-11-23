import { platformFetch } from "@/shared/api/platform";

/**
 * Client for the tutor agent settings screen: provider/model, BYOK key and spend
 * limits. Contract: docs/contracts/04-agent-settings-byok.md (v1).
 *
 * The key is write-only. Reads expose `key_source` and `key_last4` only, and
 * this module never stores, logs or returns the plaintext after a save.
 */
export const AGENT_ENDPOINTS = {
  settings: "/agent/settings",
  key: "/agent/settings/key",
  test: "/agent/settings/test",
  usage: "/agent/usage",
} as const;

export type KeySource = "user" | "workspace" | "platform" | "none";
export type KeyScope = "user" | "workspace";

export interface PriceView {
  in_per_mtok: number | null;
  out_per_mtok: number | null;
  /** "table" for a configured entry; anything else is a fallback worth warning about. */
  source: string;
}

export interface LimitLayerView {
  daily_usd: number | null;
  monthly_usd?: number | null;
  daily_tokens?: number | null;
  /** "env" | "tenant" | "default" | "user" */
  source: string;
}

export interface AgentSettingsView {
  configured: boolean;
  provider: string | null;
  model: string | null;
  base_url: string | null;
  key_source: KeySource;
  key_last4: string | null;
  key_updated_at: string | null;
  prices: PriceView;
  limits: {
    global: LimitLayerView;
    tenant: LimitLayerView;
    user: LimitLayerView;
  };
  allow_platform_key: boolean;
  agent_enabled: boolean;
  /** Requested from the contract (PR 17); absent until the backend adds it. */
  permissions?: {
    can_edit_settings: boolean;
    can_write_workspace_key: boolean;
  };
}

export interface AgentUsageWindow {
  usd: number;
  tokens: number;
  turns: number;
}

export interface AgentUsageView {
  timezone: string;
  today: AgentUsageWindow;
  month: AgentUsageWindow;
  caps: {
    user_daily_usd: number | null;
    tenant_daily_usd: number | null;
    global_daily_usd: number | null;
    global_monthly_usd: number | null;
  };
  by_billing: { platform: number; byok: number };
}

export interface KeyMetadata {
  provider: string;
  scope: KeyScope;
  last4: string;
  updated_at: string;
}

export type TestResult =
  | { ok: true; latency_ms: number }
  | { ok: false; code: string; reason: string | null };

/** Reasons the server may give when a write is refused while the agent is off. */
export function isAgentDisabled(cause: unknown): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "status" in cause &&
    (cause as { status?: number }).status === 503
  );
}

export function fetchAgentSettings(): Promise<AgentSettingsView> {
  return platformFetch<AgentSettingsView>(AGENT_ENDPOINTS.settings);
}

export function fetchAgentUsage(timezone: string): Promise<AgentUsageView> {
  return platformFetch<AgentUsageView>(
    `${AGENT_ENDPOINTS.usage}?tz=${encodeURIComponent(timezone)}`,
  );
}

export interface SettingsDraft {
  provider: string;
  model: string;
  base_url: string | null;
  limits?: {
    daily_usd: number | null;
    monthly_usd: number | null;
  };
}

export function saveAgentSettings(draft: SettingsDraft): Promise<AgentSettingsView> {
  return platformFetch<AgentSettingsView>(AGENT_ENDPOINTS.settings, {
    method: "PUT",
    body: draft,
  });
}

/** Sends the plaintext key once; the answer is metadata only. */
export function saveAgentKey(input: {
  scope: KeyScope;
  provider: string;
  model?: string | null;
  baseUrl?: string | null;
  apiKey: string;
}): Promise<KeyMetadata> {
  return platformFetch<KeyMetadata>(AGENT_ENDPOINTS.key, {
    method: "PUT",
    body: {
      scope: input.scope,
      provider: input.provider,
      ...(input.model ? { model: input.model } : {}),
      ...(input.baseUrl ? { base_url: input.baseUrl } : {}),
      api_key: input.apiKey,
    },
  });
}

/** Works while the agent is off. */
export function deleteAgentKey(scope: KeyScope): Promise<void> {
  return platformFetch<void>(`${AGENT_ENDPOINTS.key}?scope=${scope}`, {
    method: "DELETE",
  });
}

/** One cheap provider call. The only provider request allowed while the agent is off. */
export function testAgentConnection(): Promise<TestResult> {
  return platformFetch<TestResult>(AGENT_ENDPOINTS.test, { method: "POST" });
}
