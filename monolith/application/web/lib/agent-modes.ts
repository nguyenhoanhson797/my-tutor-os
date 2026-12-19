import { PlatformApiError, platformFetch } from "@/shared/api/platform";

/**
 * Typed client for per-mode and per-agent model settings (item 77 slice B; the
 * shapes of record are `platform/agent/agent_settings_router.py`).
 *
 * Every route here is behind `PLATFORM_AGENT_AGENT_SETTINGS_ENABLED`: a 404 is
 * the deployment flag being off, not a missing row, so the screen reads it as
 * `flag_off` and draws the callout instead of an error. `503 provider_unavailable`
 * is the resolver refusing (the agent is off, or a model is not configured) and
 * `422 validation_error` carries `details.fields` with machine reasons.
 *
 * Nothing in this module may carry key material: the read shapes name a provider
 * id and a model name only, every write sends an id rather than a key, and no
 * request or answer is logged. A `params` map is sampling settings, never a
 * credential.
 */

/** Sampling parameters of one binding (`agent_params` §4.2 on the server). */
export type AgentModelParams = Record<string, unknown>;

export interface AgentBindingInput {
  provider_id: string;
  model: string;
  /** Omitted keeps the stored map; `null` clears it. */
  params?: AgentModelParams | null;
}

/** A picker target: the two fields a save names, without the params map. */
export type BindingTarget = { provider_id: string; model: string };

export interface AgentBindingRow {
  provider_id: string;
  model: string;
  params: AgentModelParams;
}

/** What GET /agent/default and a card's `binding` answer: the stored row, or none. */
export type AgentBinding = AgentBindingRow | null;

/** A flat binding answer (PUT /agent/agents/{slug}/model). */
export interface AgentFlatBinding extends AgentBindingRow {
  key: string;
}

export interface AgentModeConfig {
  allow_subagents: boolean;
  max_delegations: number;
}

/** The resolver's answer for one mode; `reason` only appears when it did not resolve. */
export interface AgentModeEffective {
  provider_id: string | null;
  model: string | null;
  params: AgentModelParams;
  /** `mode`, `default` or `main:<mode>` — the server's own word, never recomputed here. */
  source: string;
  reason?: string;
}

export interface AgentModeCard {
  mode: string;
  label: string;
  guideline: string;
  config: AgentModeConfig;
  binding: AgentBinding;
  effective: AgentModeEffective;
  /** Tools the mode always carries; read-only on this page. */
  fixed: { tools: string[] };
}

/** The resolver's answer for one sub-agent. */
export interface AgentCardEffective {
  model: string | null;
  source: string;
  reason?: string;
}

export interface AgentCard {
  key: string;
  name: string;
  description: string;
  builtin: boolean;
  fixed: boolean;
  enabled: boolean;
  available: boolean;
  source_sha: string;
  source_text: string;
  binding: AgentBinding;
  effective: AgentCardEffective;
  tools: string[];
  skills: string[];
  modes: string[];
}

/**
 * PATCH /agent/modes/{mode}: an omitted field is unchanged; `guideline: null`
 * clears it, `config: null` resets it to the defaults, and a `config` object is
 * merged key by key over the stored one.
 */
export interface AgentModePatch {
  provider_id?: string;
  model?: string;
  params?: AgentModelParams | null;
  guideline?: string | null;
  config?: Partial<AgentModeConfig> | null;
}

export const AGENT_MODES_ENDPOINTS = {
  modes: "/agent/modes",
  default: "/agent/default",
  agents: "/agent/agents",
} as const;

export function modePath(mode: string): string {
  return `${AGENT_MODES_ENDPOINTS.modes}/${encodeURIComponent(mode)}`;
}

export function modeBindingPath(mode: string): string {
  return `${modePath(mode)}/binding`;
}

export function agentPath(slug: string): string {
  return `${AGENT_MODES_ENDPOINTS.agents}/${encodeURIComponent(slug)}`;
}

export function agentModelPath(slug: string): string {
  return `${agentPath(slug)}/model`;
}

export interface AgentModesApi {
  loadModes(signal?: AbortSignal): Promise<AgentModeCard[]>;
  loadDefault(signal?: AbortSignal): Promise<AgentBinding>;
  loadAgents(signal?: AbortSignal): Promise<AgentCard[]>;
  /** The answer is the card after the write. */
  patchMode(mode: string, input: AgentModePatch): Promise<AgentModeCard>;
  clearModeBinding(mode: string): Promise<void>;
  saveDefault(input: AgentBindingInput): Promise<AgentBinding>;
  setAgentEnabled(slug: string, enabled: boolean): Promise<AgentCard>;
  setAgentModel(slug: string, input: AgentBindingInput): Promise<AgentFlatBinding>;
  /** "Inherit": the agent follows the mode that starts the run again. */
  clearAgentModel(slug: string): Promise<void>;
}

function listOf<T>(payload: unknown, field: string): T[] {
  const value = (payload as Record<string, unknown> | null)?.[field];
  return Array.isArray(value) ? (value as T[]) : [];
}

export function createAgentModesApi(): AgentModesApi {
  return {
    async loadModes(signal) {
      const payload = await platformFetch<unknown>(AGENT_MODES_ENDPOINTS.modes, {
        method: "GET",
        signal,
        cache: "no-store",
      });
      return listOf<AgentModeCard>(payload, "modes");
    },
    async loadDefault(signal) {
      const payload = await platformFetch<{ binding?: AgentBinding }>(
        AGENT_MODES_ENDPOINTS.default,
        { method: "GET", signal, cache: "no-store" },
      );
      return payload?.binding ?? null;
    },
    async loadAgents(signal) {
      const payload = await platformFetch<unknown>(AGENT_MODES_ENDPOINTS.agents, {
        method: "GET",
        signal,
        cache: "no-store",
      });
      return listOf<AgentCard>(payload, "agents");
    },
    patchMode(mode, input) {
      return platformFetch<AgentModeCard>(modePath(mode), { method: "PATCH", body: input });
    },
    async clearModeBinding(mode) {
      await platformFetch<void>(modeBindingPath(mode), { method: "DELETE" });
    },
    async saveDefault(input) {
      const payload = await platformFetch<{ binding?: AgentBinding }>(
        AGENT_MODES_ENDPOINTS.default,
        { method: "PUT", body: input },
      );
      return payload?.binding ?? null;
    },
    setAgentEnabled(slug, enabled) {
      return platformFetch<AgentCard>(agentPath(slug), { method: "PATCH", body: { enabled } });
    },
    setAgentModel(slug, input) {
      return platformFetch<AgentFlatBinding>(agentModelPath(slug), { method: "PUT", body: input });
    },
    async clearAgentModel(slug) {
      await platformFetch<void>(agentModelPath(slug), { method: "DELETE" });
    },
  };
}

export type AgentModesErrorKind =
  | "flag_off"
  | "invalid"
  | "unavailable"
  | "rate_limited"
  | "unknown";

/**
 * Which failure the screen is looking at. A bare 404 is the deployment flag (the
 * router answers `not_found` after authentication, never "no such mode"), so it
 * must not read as a missing row.
 */
export function agentModesErrorKind(error: unknown): AgentModesErrorKind {
  if (!(error instanceof PlatformApiError)) return "unknown";
  if (error.status === 404 || error.code === "not_found") return "flag_off";
  if (error.status === 422 || error.code === "validation_error") return "invalid";
  if (error.code === "provider_unavailable") return "unavailable";
  if (error.status === 429 || error.code === "rate_limited") return "rate_limited";
  return "unknown";
}

/** `details.fields` as field -> machine reason, without echoing any value. */
export function agentModesFieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof PlatformApiError) || agentModesErrorKind(error) !== "invalid") return {};
  const fields = error.details?.fields;
  if (!fields || typeof fields !== "object") return {};
  return Object.fromEntries(
    Object.entries(fields as Record<string, unknown>).map(([field, value]) => [
      field,
      typeof value === "string" ? value : "invalid",
    ]),
  );
}
