import { apiFetch, apiUrl } from "@/lib/api";
import { saveUiPreferences, type UiPreferencesWire } from "@/lib/ui-preferences";

/**
 * Settings pages that keep state outside the model catalog.
 *
 * Each one registers with `registerExtension(key, …)` under the key below and
 * saves by PUT-ing its own payload to the matching endpoint. The table exists
 * so a draft can be applied for a page that is not on screen: the user edits
 * Starting points, navigates to LLM, and presses Apply — nothing is mounted to
 * run that page's own save closure any more, but its drafted payload is still
 * pending and has to land somewhere.
 *
 * The pages import their URL from here rather than writing it twice, so the
 * two paths cannot drift apart.
 */
export const EXTENSION_ENDPOINTS = {
  ui: "/api/settings/ui",
  tools: "/api/settings/enabled-tools",
  workspace: "/api/settings/workspace",
  "video-learning": "/api/settings/video-learning",
  "learner-profile": "/api/auth/profile/learner-profile",
  "document-parsing": "/api/settings/document-parsing",
  mineru: "/api/settings/mineru",
  "update-checks": "/api/system/update/settings",
  "chat-starters": "/api/settings/chat-starters",
  "chat-attachments": "/api/settings/chat-attachments",
  "chat-timeout": "/api/settings/chat-response-timeout",
  capabilities: "/api/capabilities/settings",
  memory: "/api/memory/settings",
  network: "/api/settings/network",
} as const;

export type ExtensionKey = keyof typeof EXTENSION_ENDPOINTS;

export function isExtensionKey(value: string): value is ExtensionKey {
  return value in EXTENSION_ENDPOINTS;
}

/**
 * Write one drafted payload to the endpoint that owns it.
 *
 * Resolves "local" when the payload was not written to a server. Only the UI
 * preferences can do that: a deployment without the legacy settings service
 * answers 404 for /api/settings/ui, and those preferences already live on the
 * device (theme, mode, language, code blocks), so the caller applies them
 * locally instead of failing. Every other key, and every other status, throws.
 */
export async function applyExtensionPayload(
  key: string,
  payload: unknown,
): Promise<"server" | "local"> {
  if (payload == null) throw new Error(`Missing settings payload: ${key}`);
  const guardian = /^guardian:(materials|restrictions):(.+)$/.exec(key);
  const endpoint = guardian
    ? `/api/multi-user/learners/${encodeURIComponent(guardian[2])}/${guardian[1]}`
    : isExtensionKey(key) ? EXTENSION_ENDPOINTS[key] : null;
  if (!endpoint) throw new Error(`Unknown settings section: ${key}`);
  let body = guardian?.[1] === "materials" ? { book_ids: payload } : payload;
  if (key === "document-parsing") {
    const { engine, engines, image_description_model } = payload as {
      engine: string;
      engines: Record<string, unknown>;
      image_description_model?: { profile_id: string; model_id: string } | null;
    };
    // MinerU has its own draft; never overwrite it with this page's snapshot.
    body = { engine, image_description_model, engines: Object.fromEntries(Object.entries(engines).filter(([name]) => name !== "mineru")) };
  }
  const response = await apiFetch(apiUrl(endpoint), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (key === "ui" && response.status === 404) {
    // No legacy settings service. The product API keeps the same choices on the
    // account; when that route is absent too (an older backend), the device
    // keeps them and the caller reports "local".
    const mode = await saveUiPreferences(payload as UiPreferencesWire);
    return mode === "server" ? "server" : "local";
  }
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(`${key}: ${typeof error.detail === "string" ? error.detail : `HTTP ${response.status}`}`);
  }
  return "server";
}
