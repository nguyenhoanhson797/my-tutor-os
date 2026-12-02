"use client";

/**
 * Settings routing: the six-page destination contract, the one-step alias map,
 * and where each page persists. The leaf and category registry lives in
 * ./settings-registry and is re-exported here so navigation imports stay stable.
 */
export {
  SETTINGS_CATEGORIES,
  SETTINGS_PAGE_TEXT,
  isSettingsCategoryVisible,
  isSettingsLeafVisible,
  settingsBlurb,
  settingsLabel,
  visibleSettingsChildren,
} from "./settings-registry";
export type {
  Lang,
  SettingsCategory,
  SettingsLeaf,
} from "./settings-registry";

export const SETTINGS_HUB_HREF = "/settings";

/** The six pages the approved plan serves, in plan order. */
export const SETTINGS_PLAN_PAGES = [
  "general",
  "ai-models",
  "agents",
  "skills-tools",
  "me-privacy",
  "usage-status",
  // The workspace spend/usage cap layers, approved as its own page and group.
  "usage-limits",
] as const;

export type SettingsPlanPage = (typeof SETTINGS_PLAN_PAGES)[number];

/**
 * Where every settings key lands in the six-page plan.
 *
 * This is the destination contract: the union of its values is exactly the six
 * pages, so a seventh page cannot appear here without a test noticing. Page PRs
 * work through the plan in order; until a page is built, `SETTINGS_ALIASES` below
 * carries its keys on a page that exists, so no old link ever points at a route
 * that is not served yet.
 */
export const SETTINGS_PLAN_TARGETS: Record<string, SettingsPlanPage> = {
  // General: how the app looks and talks.
  general: "general",
  appearance: "general",
  starters: "general",
  network: "general",
  overview: "general",
  // AI & Models: providers, models and keys. The plan page targets itself; the
  // model-editor keys below reach it as pages of their own until their content
  // is folded in.
  "ai-models": "ai-models",
  agent: "ai-models",
  connections: "ai-models",
  llm: "ai-models",
  "task-models": "ai-models",
  embedding: "ai-models",
  search: "ai-models",
  voice: "ai-models",
  multimodal: "ai-models",
  models: "ai-models",
  tts: "ai-models",
  stt: "ai-models",
  imagegen: "ai-models",
  videogen: "ai-models",
  image: "ai-models",
  video: "ai-models",
  // Agents: how the tutor behaves, including the external agent tabs.
  agents: "agents",
  "agent-claude-code": "agents",
  "agent-codex": "agents",
  "agent-grok": "agents",
  "agent-antigravity": "agents",
  "agent-kimi": "agents",
  "agent-opencode": "agents",
  "agent-mimo": "agents",
  "agent-hermes": "agents",
  "agent-hermes-remote": "agents",
  "agent-openclaw": "agents",
  // Skills & Tools: what the tutor can use.
  tools: "skills-tools",
  capabilities: "skills-tools",
  knowledge: "skills-tools",
  "document-parsing": "skills-tools",
  chat: "skills-tools",
  attachments: "skills-tools",
  "video-learning": "skills-tools",
  // Me & Privacy: what it knows about you.
  memory: "me-privacy",
  "learner-profile": "me-privacy",
  guardian: "me-privacy",
  "data-migration": "me-privacy",
  // Usage & Status: what it cost and whether it is healthy.
  usage: "usage-status",
  status: "usage-status",
  about: "usage-status",
  // Workspace: the spend/usage cap layers, self, workspace and member.
  "usage-limits": "usage-limits",
};

/**
 * Every key the settings hub once served, mapped straight to the page that
 * serves it now. The map is one step, not a chain, so each key names its final
 * page here: `document-parsing` goes to Memory even though it used to mean
 * `knowledge`.
 *
 * The six-page plan (General, AI & Models, Agents, Skills & Tools, Me & Privacy,
 * Usage & Status) lands one page at a time. Until a page is built, its keys
 * keep resolving to the page that carries them today, so no retired link ever
 * points at a page that does not exist. A key that is absent is its own page.
 * `progress` is not a settings page: it redirects to `/learn/progress` through
 * `legacySettingsDestination` and the static route.
 */
export const SETTINGS_ALIASES: Record<string, string> = {
  // General absorbed Appearance and the conversation-starter section.
  appearance: "general",
  starters: "general",
  // AI & Models is built: the model workspaces are real pages again, and the
  // AI agent page became the AI & Models master-detail under its plan name.
  agent: "ai-models",
  // Older names for the language-model and multimodal editors.
  models: "llm",
  image: "multimodal",
  video: "multimodal",
  // The partner, tool and usage keys the AI agent page carried land on the
  // built AI & Models page until Agents, Skills & Tools and Usage & Status
  // exist.
  tools: "ai-models",
  capabilities: "ai-models",
  attachments: "ai-models",
  "video-learning": "ai-models",
  usage: "ai-models",
  chat: "ai-models",
  agents: "ai-models",
  "agent-claude-code": "ai-models",
  "agent-codex": "ai-models",
  "agent-grok": "ai-models",
  "agent-antigravity": "ai-models",
  "agent-kimi": "ai-models",
  "agent-opencode": "ai-models",
  "agent-mimo": "ai-models",
  "agent-hermes": "ai-models",
  "agent-hermes-remote": "ai-models",
  "agent-openclaw": "ai-models",
  // Documents and knowledge belong to Memory.
  knowledge: "memory",
  "document-parsing": "memory",
  // Deployment, migration and About fold into General.
  network: "general",
  status: "general",
  about: "general",
  "data-migration": "general",
  overview: "general",
};

export function resolveSettingsKey(key: string): string {
  return SETTINGS_ALIASES[key] ?? key;
}

/** Kept as an API name for callers; every key now addresses one of four pages. */
export function settingsAnchorHref(key: string): string {
  return `${SETTINGS_HUB_HREF}/${resolveSettingsKey(key)}`;
}

// The on-disk file (under data/user/settings/) each leaf module persists to.
// Surfaced in the toolbar status line so every page says where its parameters
// live, without duplicating the string on each page. Singleton pages (no
// merged category) are keyed by pathname; leaves inside a merged category
// page share one pathname, so those are keyed by `leaf.key` instead and
// looked up via the currently scrolled-to section (see `storagePathFor`).
const STORAGE_PATHS: Record<string, string> = {
  "/settings#appearance": "data/user/settings/interface.json",
  "/settings#network": "data/user/settings/system.json",
  "/settings#workspace": "data/user/.runtime/workspaces.sqlite3",
  "/settings#llm": "data/user/settings/model_catalog.json",
  "/settings#embedding": "data/user/settings/model_catalog.json",
  "/settings#search": "data/user/settings/model_catalog.json",
  "/settings#tts": "data/user/settings/model_catalog.json",
  "/settings#stt": "data/user/settings/model_catalog.json",
  "/settings#image": "data/user/settings/model_catalog.json",
  "/settings#video": "data/user/settings/model_catalog.json",
  "/settings#video-learning": "data/user/settings/video_learning.json",
  "/settings#document-parsing": "data/user/settings/document_parsing.json",
  "/settings#memory": "data/user/settings/main.yaml",
  appearance: "data/user/settings/interface.json",
  network: "data/user/settings/system.json",
  workspace: "data/user/.runtime/workspaces.sqlite3",
  voice: "data/user/settings/model_catalog.json",
  multimodal: "data/user/settings/model_catalog.json",
  connections: "data/user/settings/model_catalog.json",
  "task-models": "data/user/settings/model_catalog.json",
  knowledge: "data/user/settings/document_parsing.json",
  "video-learning": "data/user/settings/video_learning.json",
  starters: "data/user/settings/interface.json",
  memory: "data/user/settings/main.yaml",
  llm: "data/user/settings/model_catalog.json",
  embedding: "data/user/settings/model_catalog.json",
  search: "data/user/settings/model_catalog.json",
  tts: "data/user/settings/model_catalog.json",
  stt: "data/user/settings/model_catalog.json",
  imagegen: "data/user/settings/model_catalog.json",
  videogen: "data/user/settings/model_catalog.json",
  tools: "data/user/settings/interface.json",
  attachments: "data/user/settings/system.json",
  capabilities: "data/user/settings/main.yaml · agents.yaml",
  "agent-claude-code": "data/user/settings/subagent.json",
  "agent-codex": "data/user/settings/subagent.json",
  "agent-grok": "data/user/settings/subagent.json",
  "agent-antigravity": "data/user/settings/subagent.json",
  "agent-kimi": "data/user/settings/subagent.json",
  "agent-opencode": "data/user/settings/subagent.json",
  "agent-mimo": "data/user/settings/subagent.json",
};

export function storagePathFor(
  pathname: string,
  activeSection?: string | null,
): string | null {
  if (pathname === SETTINGS_HUB_HREF) {
    return activeSection ? (STORAGE_PATHS[activeSection] ?? null) : null;
  }
  const key = resolveSettingsKey(pathname.replace(/^\/settings[\/#]?/, ""));
  if (key === "general") return "data/user/settings/interface.json";
  if (key.startsWith("agent-")) return "data/user/settings/subagent.json";
  return STORAGE_PATHS[key] ?? STORAGE_PATHS[pathname] ?? null;
}
