"use client";

import { type ComponentType } from "react";
import { Bot } from "lucide-react";

import { PlatformApiError } from "@/shared/api/platform";
import { agentFieldErrors } from "@/lib/agent-settings";
import {
  ClaudeGlyph,
  CodexGlyph,
  GeminiGlyph,
  OpencodeGlyph,
} from "@/features/settings/components/agent-icons";
import type { AgentBackend } from "@/lib/agent-backends";

/**
 * The row states and wording an own-account backend engine can be in, shared by
 * the AI & Models rail row and its detail pane. Extracted from the former
 * AgentBackendsSection so the rail and the pane cannot drift apart: one state
 * machine, one set of sentences, whatever surface shows them.
 */

export type RowState =
  | "blocked"
  | "provider_guard"
  | "sign_in_unknown"
  | "pending"
  | "not_installed"
  | "signed_out"
  | "models_require_acp"
  | "ready"
  | "selectable_default"
  | "unavailable"
  | "no_models"
  | "error";

export function rowState(backend: AgentBackend): RowState {
  if (backend.reason === "error") return "error";
  // The policy is authoritative even when the tool is present: a blocked row
  // never gains a picker just because detection succeeded.
  if (backend.policy === "blocked") return "blocked";
  if (!backend.installed) return "not_installed";
  // opencode can reach Claude and ChatGPT through provider paths whose
  // per-provider guard is not built. The server refuses it (reason
  // provider_guard); an older server without the field keeps the id guard.
  if (backend.id === "opencode" && !backend.selectable) return "provider_guard";
  // false means the tool's own status command says signed out, and null means
  // it has no readable answer; neither offers a picker. The server agrees: a
  // selectable row always carries a confirmed sign-in.
  if (backend.signed_in === false) return "signed_out";
  if (backend.signed_in === null && !backend.selectable) return "sign_in_unknown";
  // The server's save-side verdict wins: a selectable row is one the tutor may
  // run on, whatever else detection hedged about.
  if (backend.selectable) {
    return backend.models.length > 0 ? "ready" : "selectable_default";
  }
  if (backend.policy === "pending") return "pending";
  if (backend.models.length > 0) return "ready";
  if (backend.reason === "models_require_acp") return "models_require_acp";
  if (backend.available) return "no_models";
  return "unavailable";
}

type StatusTone = {
  label: string;
  tone: string;
  dot: string;
};

export function rowStatus(
  state: RowState,
  t: (key: string, values?: Record<string, unknown>) => string,
): StatusTone {
  return {
    blocked: {
      label: t("Policy blocked"),
      tone: "text-muted-foreground",
      dot: "bg-border",
    },
    provider_guard: {
      label: t("Check providers"),
      tone: "text-warning",
      dot: "bg-warning",
    },
    sign_in_unknown: {
      label: t("Sign-in unknown"),
      tone: "text-warning",
      dot: "bg-warning",
    },
    pending: {
      label: t("Waiting on OpenAI"),
      tone: "text-warning",
      dot: "bg-warning",
    },
    not_installed: {
      label: t("Not installed on this computer"),
      tone: "text-muted-foreground",
      dot: "bg-border",
    },
    signed_out: {
      label: t("Signed out"),
      tone: "text-warning",
      dot: "bg-warning",
    },
    models_require_acp: {
      label: t("Connect over ACP"),
      tone: "text-warning",
      dot: "bg-warning",
    },
    ready: {
      label: t("Detected — uses your own account"),
      tone: "text-success",
      dot: "bg-success",
    },
    selectable_default: {
      label: t("Detected — uses your own account"),
      tone: "text-success",
      dot: "bg-success",
    },
    unavailable: {
      label: t("Unavailable right now"),
      tone: "text-muted-foreground",
      dot: "bg-border",
    },
    no_models: {
      label: t("No models reported"),
      tone: "text-muted-foreground",
      dot: "bg-border",
    },
    error: {
      label: t("Couldn't read this tool"),
      tone: "text-destructive",
      dot: "bg-destructive",
    },
  }[state];
}

/**
 * The per-mode note: a backend can drive one connection mode with another
 * closed (Antigravity runs headless CLI while its ACP mode stays blocked). The
 * row says which mode is closed instead of blocking the whole backend.
 */
export function modeNote(
  backend: AgentBackend,
  t: (key: string, values?: Record<string, unknown>) => string,
): string | null {
  if (backend.mode_policies.acp === "blocked") {
    return t("CLI mode only — ACP needs a human.");
  }
  return null;
}

export function rowDetail(
  state: RowState,
  backend: AgentBackend,
  t: (key: string, values?: Record<string, unknown>) => string,
): string {
  return {
    blocked: t("Not supported for automated tutor sessions."),
    provider_guard: t(
      "Connect an approved provider in opencode, then reopen Settings.",
    ),
    sign_in_unknown: t(
      "Couldn't confirm {{tool}}'s sign-in. Try again.",
      { tool: backend.label },
    ),
    pending: t(
      "Automated tutor sessions stay off until OpenAI confirms Sign in with ChatGPT.",
    ),
    not_installed: t(
      "Install {{tool}} from its official installer, then reopen Settings.",
      { tool: backend.label },
    ),
    signed_out: t(
      "Sign in to {{tool}} on this computer, then reopen Settings.",
      { tool: backend.label },
    ),
    models_require_acp: t(
      "{{tool}} reports its models only when it is connected over ACP.",
      { tool: backend.label },
    ),
    ready: t("Native models reported by {{tool}}.", { tool: backend.label }),
    selectable_default: t(
      "The tutor runs on {{tool}} with the model set in the app.",
      { tool: backend.label },
    ),
    unavailable: t("This backend is not available right now."),
    no_models: t("This backend reported no models."),
    error: t(
      "Check that {{tool}} is working on this computer, then try again.",
      { tool: backend.label },
    ),
  }[state];
}

/**
 * The field code the save route refused with, turned into a sentence. The
 * server owns the truth (it validated against detection); this only words it.
 */
export function saveErrorMessage(
  error: unknown,
  tool: string,
  t: (key: string, values?: Record<string, unknown>) => string,
): string {
  if (error instanceof PlatformApiError) {
    const code = agentFieldErrors(error)["tutor_backend"];
    if (code === "disabled")
      return t("Backends are not enabled on this server yet.");
    if (code === "backend_turned_off")
      return t("This engine is turned off. Offer it again, then choose it.");
    if (code === "unknown_backend")
      return t("That tool was not detected. Reopen Settings and try again.");
    if (code === "not_available")
      return t("{{tool}} is not available right now. Reopen Settings and try again.", {
        tool,
      });
    if (code === "policy_pending")
      return t(
        "Automated tutor sessions stay off until OpenAI confirms Sign in with ChatGPT.",
      );
    if (code === "policy_blocked")
      return t("Not supported for automated tutor sessions.");
    if (code === "provider_guard")
      return t("Connect an approved provider in opencode, then reopen Settings.");
    if (code === "sign_in_unknown")
      return t("Couldn't confirm {{tool}}'s sign-in. Try again.", { tool });
    if (code === "model_required")
      return t("Choose a model for {{tool}}.", { tool });
    if (code === "unknown_model")
      return t("That model was not reported by {{tool}}. Reopen Settings and try again.", {
        tool,
      });
    if (code) return t("This choice could not be saved. Try again.");
    if (error.status === 403 || error.code === "forbidden")
      return t("You do not have permission to change this setting.");
    if (error.status === 404 || error.code === "not_found")
      return t("This setting is no longer available. Reload the page.");
  }
  return t("This choice could not be saved. Try again.");
}

export const BACKEND_GLYPHS: Record<string, ComponentType<{ size?: number }>> = {
  claude: ClaudeGlyph,
  codex: CodexGlyph,
  antigravity: GeminiGlyph,
  opencode: OpencodeGlyph,
};
