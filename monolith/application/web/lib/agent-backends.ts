/**
 * Typed contract for the own-account agent backends.
 *
 * The call itself lives in the existing `createAgentSettingsApi()` client, next
 * to `/agent/settings` and `/agent/usage`; this module owns the row shape and
 * the defensive parser only.
 */

/**
 * Build-time web switch for the surface. Off by default: the section renders
 * nothing until a deployment opts in, and the backend route answers 404 while
 * its own flag is off.
 */
export const AGENT_BACKENDS_FLAG = "NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS";

export function parseAgentBackendsFlag(
  raw: string | null | undefined,
): boolean {
  return /^(1|true|yes|on)$/i.test((raw ?? "").trim());
}

export const AGENT_BACKENDS_ENABLED = parseAgentBackendsFlag(
  process.env.NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS,
);

export type AgentBackendMode = "acp" | "cli";
export type AgentBackendModelsSource = "cli" | "acp" | "none";
export type AgentBackendPolicy = "allowed" | "conditions" | "pending" | "blocked";
export type AgentBackendReason =
  | "not_installed"
  | "signed_out"
  | "models_require_acp"
  | "error";

export interface AgentBackendModel {
  id: string;
  label: string;
}

export interface AgentBackend {
  id: string;
  label: string;
  installed: boolean;
  version: string | null;
  /** `null` means the tool has no status command or its answer was unreadable. */
  signed_in: boolean | null;
  mode: AgentBackendMode;
  available: boolean;
  models_source: AgentBackendModelsSource;
  models: AgentBackendModel[];
  /**
   * Terms verdict for automated tutor sessions — the mode the driver runs.
   * A value the client does not know is treated as blocked, so an older
   * payload cannot make a tool selectable by accident.
   */
  policy: AgentBackendPolicy;
  /**
   * The same verdict per connection mode. A tool can drive one mode and have
   * another closed: Antigravity runs headless CLI (allowed) while its ACP
   * mode stays blocked. Unknown entries fail closed like `policy` does.
   */
  mode_policies: Partial<Record<AgentBackendMode, AgentBackendPolicy>>;
  reason: AgentBackendReason | null;
  /**
   * The server's save-side answer: may this backend be chosen as the tutor's
   * backend? Absent on a server from before it existed, which reads as false —
   * a server without the field has no save route either. The reason names why
   * not; an unknown reason still renders, as the generic refusal.
   */
  selectable: boolean;
  selectable_reason: string | null;
}

const REASONS = new Set<AgentBackendReason>([
  "not_installed",
  "signed_out",
  "models_require_acp",
  "error",
]);

const POLICIES = new Set<AgentBackendPolicy>([
  "allowed",
  "conditions",
  "pending",
  "blocked",
]);

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseModels(value: unknown): AgentBackendModel[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const entry = raw as Record<string, unknown>;
    const id = stringValue(entry.id);
    if (!id) return [];
    return [{ id, label: stringValue(entry.label) ?? id }];
  });
}

function parseModePolicies(
  value: unknown,
): Partial<Record<AgentBackendMode, AgentBackendPolicy>> {
  if (!value || typeof value !== "object") return {};
  const parsed: Partial<Record<AgentBackendMode, AgentBackendPolicy>> = {};
  for (const [mode, verdict] of Object.entries(value)) {
    if (mode !== "cli" && mode !== "acp") continue;
    parsed[mode] =
      typeof verdict === "string" && POLICIES.has(verdict as AgentBackendPolicy)
        ? (verdict as AgentBackendPolicy)
        : "blocked";
  }
  return parsed;
}

/**
 * Read the endpoint payload defensively. A backend the server does not describe
 * yet is dropped rather than guessed; the screen only shows what was reported,
 * including the native model ids.
 */
export function parseAgentBackends(payload: unknown): AgentBackend[] {
  if (!payload || typeof payload !== "object") return [];
  const list = (payload as { backends?: unknown }).backends;
  if (!Array.isArray(list)) return [];
  return list.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const entry = raw as Record<string, unknown>;
    const id = stringValue(entry.id);
    if (!id) return [];
    const reason = stringValue(entry.reason) as AgentBackendReason | null;
    const source = stringValue(entry.models_source);
    const policy = stringValue(entry.policy) as AgentBackendPolicy | null;
    return [
      {
        id,
        label: stringValue(entry.label) ?? id,
        installed: entry.installed === true,
        version: stringValue(entry.version),
        signed_in:
          typeof entry.signed_in === "boolean" ? entry.signed_in : null,
        mode: entry.mode === "acp" ? "acp" : "cli",
        available: entry.available === true,
        models_source:
          source === "cli" || source === "acp" || source === "none"
            ? source
            : "none",
        models: parseModels(entry.models),
        policy: policy && POLICIES.has(policy) ? policy : "blocked",
        mode_policies: parseModePolicies(entry.mode_policies),
        reason: reason && REASONS.has(reason) ? reason : null,
        selectable: entry.selectable === true,
        selectable_reason: stringValue(entry.selectable_reason),
      },
    ];
  });
}
