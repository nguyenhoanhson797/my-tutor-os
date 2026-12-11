import { platformFetch } from "@/shared/api/platform";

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
  return AGENT_PROVIDERS.find((provider) => provider.id === id)?.label ?? id;
}

export function providerModels(id: string | null | undefined): string[] {
  if (!id) return [];
  return AGENT_PROVIDERS.find((provider) => provider.id === id)?.models ?? [];
}

export function providerKeyHint(id: string | null | undefined): string {
  if (!id) return "";
  return AGENT_PROVIDERS.find((provider) => provider.id === id)?.keyHint ?? "";
}

/**
 * The tutor's own-account backend choice (0.0.8).
 *
 * This is the shape the server *reads back*: `provider` is the API provider
 * path (or, when `profile_id` is present, one of the owner's saved provider
 * profiles with the model the choice starts from), and `cli` names a detected
 * tool and the model that tool itself reported. A save sends
 * `TutorBackendChoice`, where a profile is the distinct `kind: "profile"`.
 */
export type TutorBackend =
  | { kind: "provider"; profile_id?: string | null; model?: string | null }
  | { kind: "cli"; id: string; model: string | null };

/** One model of a personal provider profile, with the advanced config the editor owns. */
export interface ProviderProfileModel {
  model_id: string;
  display_name: string | null;
  context_window: number | null;
  max_output_tokens: number | null;
  multimodal: boolean;
  /** Pins the model to the top of the chat picker, within its profile. */
  favourite: boolean;
  /** Removes the model from the chat picker for new picks (a saved default still shows, labelled). */
  hidden: boolean;
  reasoning_effort: string | null;
  extra_params: Record<string, unknown>;
}

/** One owner's named custom provider. Personal: every read is scoped to the caller. */
export interface ProviderProfile {
  id: string;
  name: string;
  base_url: string | null;
  /** Off keeps the profile's models and key, but the chat never uses it (migration 0044). */
  enabled: boolean;
  has_key: boolean;
  key_last4: string | null;
  key_updated_at: string | null;
  models: ProviderProfileModel[];
}

export interface ProviderProfileInput {
  name?: string;
  /** `null` clears the override; absent leaves it (PATCH). */
  base_url?: string | null;
  /** Absent leaves the switch alone (PATCH). */
  enabled?: boolean;
}

export interface ProviderProfileModelInput {
  model_id: string;
  display_name?: string | null;
  context_window?: number | null;
  max_output_tokens?: number | null;
  multimodal?: boolean;
  favourite?: boolean;
  hidden?: boolean;
  reasoning_effort?: string | null;
  extra_params?: Record<string, unknown>;
}

/** The values the runtime's reasoning plumbing understands, in display order. */
export const PROVIDER_REASONING_EFFORTS = [
  "none",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type TutorBackendChoice =
  | { kind: "provider" }
  | { kind: "cli"; id: string; model: string | null }
  | { kind: "profile"; profile_id: string; model?: string | null };

export const PROVIDERS_ENDPOINT = "/agent/providers";

function providerEndpoint(profileId: string): string {
  return `${PROVIDERS_ENDPOINT}/${encodeURIComponent(profileId)}`;
}

/** The personal provider-profile routes. Every read is scoped to the caller. */
export const providerProfileApi = {
  async loadProviders(signal?: AbortSignal): Promise<ProviderProfile[]> {
    const payload = await platformFetch<{ providers?: ProviderProfile[] }>(
      PROVIDERS_ENDPOINT,
      { method: "GET", signal, cache: "no-store" },
    );
    return Array.isArray(payload.providers) ? payload.providers : [];
  },
  createProvider(input: ProviderProfileInput): Promise<ProviderProfile> {
    return platformFetch<ProviderProfile>(PROVIDERS_ENDPOINT, {
      method: "POST",
      body: input,
    });
  },
  updateProvider(profileId: string, input: ProviderProfileInput): Promise<ProviderProfile> {
    return platformFetch<ProviderProfile>(providerEndpoint(profileId), {
      method: "PATCH",
      body: input,
    });
  },
  async deleteProvider(profileId: string): Promise<void> {
    await platformFetch<void>(providerEndpoint(profileId), { method: "DELETE" });
  },
  saveProviderModels(
    profileId: string,
    models: ProviderProfileModelInput[],
  ): Promise<ProviderProfile> {
    return platformFetch<ProviderProfile>(`${providerEndpoint(profileId)}/models`, {
      method: "PUT",
      body: { models },
    });
  },
  saveProviderKey(profileId: string, apiKey: string): Promise<ProviderProfile> {
    return platformFetch<ProviderProfile>(`${providerEndpoint(profileId)}/key`, {
      method: "PUT",
      body: { api_key: apiKey },
    });
  },
};
