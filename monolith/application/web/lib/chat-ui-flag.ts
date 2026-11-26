/**
 * Which chat shell renders a migrated surface.
 *
 * `legacy` is the default, and the only value a build without an explicit
 * opt-in can produce. PR 1 does not migrate any surface; the flag exists so
 * the parity harness can point at the assistant-ui shell before a route does.
 */
export type ChatUi = "legacy" | "assistant-ui";

export function resolveChatUi(value?: string | null): ChatUi {
  return value?.trim().toLowerCase() === "assistant-ui" ? "assistant-ui" : "legacy";
}

/** Client-safe read: only the public variable is inlined into a browser bundle. */
export function chatUiFromEnv(
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): ChatUi {
  return resolveChatUi(env.NEXT_PUBLIC_CHAT_UI ?? env.MYTUTOROS_CHAT_UI);
}
