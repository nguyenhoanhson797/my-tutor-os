import type { AgentBinding, BindingTarget } from "@/lib/agent-modes";

/**
 * The resolver's own vocabulary, in plain English.
 *
 * Everything the server says about *why* a model did not bind arrives as one of
 * these machine reasons (`run_models.REASON_*`); the screen never invents a
 * cause and never reports one it does not know. An unknown reason falls back to
 * the neutral "not available right now" line rather than showing the code.
 */

type Translate = (key: string, values?: Record<string, unknown>) => string;

const REASON_KEYS: Record<string, string> = {
  mode_model_unconfigured: "No model is set for this mode yet.",
  default_model_unconfigured: "No default model is set yet.",
  provider_disabled: "The provider saved for this setting is turned off.",
  key_missing: "The provider saved for this setting has no key.",
  key_unreadable: "The saved provider key cannot be read on the server.",
  model_disabled: "The saved model is no longer listed by its provider.",
  invalid_agent_file: "This agent's AGENT.md could not be read.",
};

export function reasonLabel(t: Translate, reason?: string | null): string {
  if (!reason) return t("This model is not available right now.");
  return t(REASON_KEYS[reason] ?? "This model is not available right now.");
}

/**
 * Where a mode's model came from: its own binding ("mode"), the default binding
 * ("default"), or — when a mode names no model and no default is set — the
 * server's own word, which is one of those two with the reason attached.
 */
export function modeSourceLabel(t: Translate, source: string): string {
  if (source === "mode") return t("This mode uses its own model.");
  return t("This mode follows the default model.");
}

/**
 * Where an agent's model came from: "agent" (its own binding), "document" (the
 * model written in its AGENT.md) or "main:<mode>" (inherited from the mode that
 * starts the run).
 */
export function agentSourceLabel(t: Translate, source: string): string {
  if (source === "agent") return t("This agent uses its own model.");
  if (source === "document") return t("This agent uses the model in its AGENT.md.");
  if (source.startsWith("main:")) {
    const mode = source.slice("main:".length);
    const label = mode.charAt(0).toUpperCase() + mode.slice(1);
    return t("Follows the {{mode}} mode model.", { mode: label });
  }
  return t("This model is not available right now.");
}

/** The picker's current target, or null when the setting has no binding. */
export function bindingTarget(binding: AgentBinding): BindingTarget | null {
  if (!binding) return null;
  return { provider_id: binding.provider_id, model: binding.model };
}

/** True when a picker target differs from what is stored. */
export function targetChanged(
  stored: BindingTarget | null,
  next: BindingTarget | null,
): boolean {
  if (!next) return false;
  if (!stored) return true;
  return stored.provider_id !== next.provider_id || stored.model !== next.model;
}
