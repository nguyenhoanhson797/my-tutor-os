"use client";

import {
  AudioLines,
  Bot,
  Boxes,
  Brain,
  BrainCircuit,
  Clapperboard,
  Database,
  Image as ImageIcon,
  Info,
  KeyRound,
  Library,
  ListChecks,
  MessagesSquare,
  Mic,
  Network,
  Palette,
  Paperclip,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UserRound,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import {
  ClaudeGlyph,
  CodexGlyph,
  GeminiGlyph,
  GrokGlyph,
  HermesGlyph,
  KimiGlyph,
  MimoGlyph,
  OpenClawGlyph,
  OpencodeGlyph,
} from "@/features/settings/components/agent-icons";
import type { ServiceName } from "@/features/settings/store/SettingsStore";
import type { SettingsAccess } from "@/features/settings/navigation/settings-access";

/**
 * Settings information architecture.
 *
 * Independent settings pages, with legacy fragment aliases preserved.
 * This module remains the source for labels, visibility,
 * search metadata, and persistence hints.
 */

export type Lang = { zh: string; en: string };

export interface SettingsLeaf {
  key: string;
  href: string;
  label: Lang;
  blurb: Lang;
  icon: LucideIcon;
  /** Model-service leaves carry a configured/not chip from the catalog. */
  service?: ServiceName;
  /** Hidden from non-admin users (the backend rejects them anyway). */
  adminOnly?: boolean;
  /** Edits the legacy settings service; hidden where that service is absent. */
  legacyOnly?: boolean;
}

export interface SettingsCategory {
  key: string;
  label: Lang;
  /** One-line descriptor shown on the hub block. */
  blurb: Lang;
  icon: LucideIcon;
  /** Canonical in-document category anchor. */
  href: string;
  /** Nested anchors (omitted for direct-section categories). */
  children?: SettingsLeaf[];
  /** Shown only when the backend reports an active learner policy. */
  learnerOnly?: boolean;
  /** Shown only to authenticated standard users who may act as guardians. */
  guardianOnly?: boolean;
  /** Edits the legacy settings service; hidden where that service is absent. */
  legacyOnly?: boolean;
}

export function isSettingsLeafVisible(
  leaf: SettingsLeaf,
  access: SettingsAccess,
): boolean {
  if (leaf.legacyOnly && access.hideLegacyOnly) return false;
  return !(leaf.adminOnly && access.hideAdminOnly);
}

export function isSettingsCategoryVisible(
  category: SettingsCategory,
  access: SettingsAccess,
): boolean {
  if (category.learnerOnly && !access.showLearnerOnly) return false;
  if (category.guardianOnly && !access.showGuardianOnly) return false;
  if (category.legacyOnly && access.hideLegacyOnly) return false;
  return (
    !category.children ||
    category.children.some((leaf) => isSettingsLeafVisible(leaf, access))
  );
}

export function visibleSettingsChildren(
  categoryKey: string,
  access: SettingsAccess,
): SettingsLeaf[] {
  return (
    SETTINGS_CATEGORIES.find((category) => category.key === categoryKey)
      ?.children ?? []
  ).filter((leaf) => isSettingsLeafVisible(leaf, access));
}

const MODEL_CHILDREN: SettingsLeaf[] = [
  {
    key: "agent",
    href: "/settings/agent",
    label: { zh: "AI 智能体", en: "AI agent" },
    blurb: {
      zh: "为导师智能体选择提供方、模型、自有 API 密钥和消费上限。",
      en: "Provider, model, your own API key, and spend caps for the tutor agent.",
    },
    icon: Bot,
  },
  {
    key: "voice",
    href: "/settings/voice",
    label: { en: "Voice", zh: "语音" },
    blurb: {
      en: "Speech synthesis and transcription models with saved providers.",
      zh: "使用已配置的提供方管理语音合成与语音识别模型。",
    },
    icon: AudioLines,
    legacyOnly: true,
  },
  {
    key: "multimodal",
    href: "/settings/multimodal",
    label: { en: "Multimodal generation", zh: "多模态生成" },
    blurb: {
      en: "Image and video generation models with saved providers.",
      zh: "使用已配置的提供方管理图片与视频生成模型。",
    },
    icon: ImageIcon,
    legacyOnly: true,
  },
  {
    key: "connections",
    href: "/settings#connections",
    label: { zh: "提供方", en: "Providers" },
    blurb: {
      zh: "管理提供方的名称、地址、密钥并测试连接。",
      en: "Manage provider names, addresses, credentials, and connectivity.",
    },
    icon: KeyRound,
    legacyOnly: true,
  },
  {
    key: "llm",
    href: "/settings#llm",
    label: { zh: "语言模型", en: "Language models" },
    blurb: {
      zh: "模型名称、上下文窗口、能力与连接测试。",
      en: "Model names, context windows, capabilities, and connection tests.",
    },
    icon: Brain,
    service: "llm",
    legacyOnly: true,
  },
  {
    key: "task-models",
    href: "/settings#task-models",
    label: { zh: "后台任务模型", en: "Task models" },
    blurb: {
      zh: "MyTutorOS 自己发起的调用使用的模型。",
      en: "The model behind the calls MyTutorOS makes on its own.",
    },
    icon: ListChecks,
    legacyOnly: true,
  },
  {
    key: "embedding",
    href: "/settings#embedding",
    label: { zh: "嵌入模型", en: "Embedding models" },
    blurb: {
      zh: "嵌入模型、维度与连接测试。",
      en: "Embedding models, dimensions, and connection tests.",
    },
    icon: Database,
    service: "embedding",
    legacyOnly: true,
  },
  {
    key: "search",
    href: "/settings#search",
    label: { zh: "搜索", en: "Search" },
    blurb: { zh: "联网搜索供应商。", en: "Web search providers." },
    icon: Search,
    service: "search",
    legacyOnly: true,
  },
  {
    key: "tts",
    href: "/settings#tts",
    label: { zh: "语音合成", en: "Text-to-Speech" },
    blurb: {
      zh: "朗读助手回复的 TTS 供应商。",
      en: "Text-to-speech for reading replies aloud.",
    },
    icon: AudioLines,
    service: "tts",
    legacyOnly: true,
  },
  {
    key: "stt",
    href: "/settings#stt",
    label: { zh: "语音识别", en: "Speech-to-Text" },
    blurb: {
      zh: "转写麦克风录音的 STT 供应商。",
      en: "Speech-to-text for the composer microphone.",
    },
    icon: Mic,
    service: "stt",
    legacyOnly: true,
  },
  {
    key: "imagegen",
    href: "/settings#imagegen",
    label: { zh: "文生图", en: "Image Generation" },
    blurb: {
      zh: "chat imagegen 工具使用的文生图模型。",
      en: "Text-to-image model for the chat imagegen tool.",
    },
    icon: ImageIcon,
    service: "imagegen",
    legacyOnly: true,
  },
  {
    key: "videogen",
    href: "/settings#videogen",
    label: { zh: "文生视频", en: "Video Generation" },
    blurb: {
      zh: "chat videogen 工具使用的文生视频模型。",
      en: "Text-to-video model for the chat videogen tool.",
    },
    icon: Clapperboard,
    service: "videogen",
    legacyOnly: true,
  },
];

const CHAT_CHILDREN: SettingsLeaf[] = [
  {
    key: "video-learning",
    href: "/settings#video-learning",
    label: { zh: "视频学习", en: "Video Learning" },
    blurb: {
      zh: "原生 YouTube 与本地 Invidious 播放供应商。",
      en: "Native YouTube and local Invidious playback providers.",
    },
    icon: Clapperboard,
    adminOnly: true,
    legacyOnly: true,
  },
  {
    key: "tools",
    href: "/settings#tools",
    label: { zh: "工具", en: "Tools" },
    blurb: {
      zh: "对话智能体可调用的内置工具。",
      en: "Built-in tools the chat agent can invoke.",
    },
    icon: Wrench,
    legacyOnly: true,
  },
  {
    key: "capabilities",
    href: "/settings#capabilities",
    label: { zh: "能力", en: "Capabilities" },
    blurb: {
      zh: "各能力的 LLM 参数与运行时旋钮。",
      en: "Per-capability LLM parameters and runtime knobs.",
    },
    icon: SlidersHorizontal,
    legacyOnly: true,
  },
  {
    key: "starters",
    href: "/settings#starters",
    label: { zh: "起始建议", en: "Starting points" },
    blurb: {
      zh: "主页输入框下方那三行引导的素材范围。",
      en: "How much history shapes the three lines under the composer.",
    },
    icon: Sparkles,
    legacyOnly: true,
  },
  {
    key: "attachments",
    href: "/settings#attachments",
    label: { zh: "附件", en: "Attachments" },
    blurb: {
      zh: "聊天附件的大小上限与文本提取预算。",
      en: "Upload caps and extraction budgets for chat attachments.",
    },
    icon: Paperclip,
    adminOnly: true,
    legacyOnly: true,
  },
];

const AGENT_CHILDREN: SettingsLeaf[] = [
  {
    key: "agent-claude-code",
    href: "/settings#agent-claude-code",
    label: { zh: "Claude Code", en: "Claude Code" },
    blurb: {
      zh: "MyTutorOS 调用本机 Claude Code 时的模型、推理强度与运行参数。",
      en: "Model, reasoning effort, and run params for the local Claude Code.",
    },
    // Brand glyph shares the lucide call signature (size/className).
    icon: ClaudeGlyph as unknown as LucideIcon,
    adminOnly: true,
    legacyOnly: true,
  },
  {
    key: "agent-codex",
    href: "/settings#agent-codex",
    label: { zh: "Codex", en: "Codex" },
    blurb: {
      zh: "MyTutorOS 调用本机 Codex 时的模型、推理强度与运行参数。",
      en: "Model, reasoning effort, and run params for the local Codex.",
    },
    icon: CodexGlyph as unknown as LucideIcon,
    adminOnly: true,
    legacyOnly: true,
  },
  {
    key: "agent-grok",
    href: "/settings#agent-grok",
    label: { zh: "Grok CLI", en: "Grok CLI" },
    blurb: {
      zh: "MyTutorOS 调用本机 Grok CLI 时的模型、推理强度与权限模式。",
      en: "Model, reasoning effort, and permission mode for the local Grok CLI.",
    },
    icon: GrokGlyph as unknown as LucideIcon,
    adminOnly: true,
    legacyOnly: true,
  },
  {
    // Gemini CLI's supported replacement.
    key: "agent-antigravity",
    href: "/settings#agent-antigravity",
    label: { zh: "Antigravity CLI", en: "Antigravity CLI" },
    blurb: {
      zh: "MyTutorOS 调用本机 Antigravity CLI 时的模型与运行参数。",
      en: "Model and run params for the local Antigravity CLI.",
    },
    icon: GeminiGlyph as unknown as LucideIcon,
    adminOnly: true,
    legacyOnly: true,
  },
  {
    key: "agent-kimi",
    href: "/settings#agent-kimi",
    label: { zh: "Kimi CLI", en: "Kimi CLI" },
    blurb: {
      zh: "MyTutorOS 调用本机 Kimi CLI 时的模型与运行参数。",
      en: "Model and run params for the local Kimi CLI.",
    },
    icon: KimiGlyph as unknown as LucideIcon,
    adminOnly: true,
    legacyOnly: true,
  },
  {
    key: "agent-opencode",
    href: "/settings#agent-opencode",
    label: { zh: "opencode", en: "opencode" },
    blurb: {
      zh: "MyTutorOS 调用本机 opencode 时的模型、推理强度与运行参数。",
      en: "Model, reasoning effort, and run params for the local opencode.",
    },
    icon: OpencodeGlyph as unknown as LucideIcon,
    adminOnly: true,
    legacyOnly: true,
  },
  {
    key: "agent-mimo",
    href: "/settings#agent-mimo",
    label: { zh: "MiMo Code", en: "MiMo Code" },
    blurb: {
      zh: "MyTutorOS 调用本机 MiMo Code 时的模型、推理强度与运行参数。",
      en: "Model, reasoning effort, and run params for the local MiMo Code.",
    },
    icon: MimoGlyph as unknown as LucideIcon,
    adminOnly: true,
    legacyOnly: true,
  },
  {
    key: "agent-hermes",
    href: "/settings#agent-hermes",
    label: { zh: "Hermes Agent", en: "Hermes Agent" },
    blurb: {
      zh: "MyTutorOS 调用本机 Hermes Agent 时的模型、推理强度与运行参数。",
      en: "Model, reasoning effort, and run params for the local Hermes Agent.",
    },
    icon: HermesGlyph as unknown as LucideIcon,
    adminOnly: true,
    legacyOnly: true,
  },
  {
    key: "agent-hermes-remote",
    href: "/settings#agent-hermes-remote",
    label: { zh: "Hermes Agent（远程）", en: "Hermes Agent (remote)" },
    blurb: {
      zh: "通过 HTTP 网关调用远程 Hermes Agent，并按会话保持上下文。",
      en: "Call a remote Hermes Agent over HTTP with per-chat session continuity.",
    },
    icon: HermesGlyph as unknown as LucideIcon,
    adminOnly: true,
    legacyOnly: true,
  },
  {
    key: "agent-openclaw",
    href: "/settings#agent-openclaw",
    label: { zh: "OpenClaw", en: "OpenClaw" },
    blurb: {
      zh: "MyTutorOS 通过 Gateway 或本地模式调用 OpenClaw 的运行参数。",
      en: "Gateway or local-mode run params for the local OpenClaw agent.",
    },
    icon: OpenClawGlyph as unknown as LucideIcon,
    adminOnly: true,
    legacyOnly: true,
  },
];

export const SETTINGS_CATEGORIES: SettingsCategory[] = [
  {
    key: "appearance",
    label: { zh: "外观", en: "Appearance" },
    blurb: { zh: "视觉主题与代码块", en: "Theme and code blocks" },
    icon: Palette,
    href: "/settings#appearance",
  },
  {
    key: "network",
    label: { zh: "网络", en: "Network" },
    blurb: {
      zh: "端口、浏览器 API 地址与 CORS",
      en: "Ports, browser API base, and CORS",
    },
    icon: Network,
    href: "/settings#network",
    legacyOnly: true,
  },
  {
    key: "models",
    label: { zh: "模型", en: "Models" },
    blurb: {
      zh: "语言、向量、搜索、语音与生成模型",
      en: "Language, embedding, search, voice, and generation models",
    },
    icon: Boxes,
    href: "/settings#models",
    children: MODEL_CHILDREN,
  },
  {
    key: "knowledge",
    label: { zh: "知识库", en: "Knowledge Base" },
    blurb: { zh: "文档解析引擎", en: "Document parsing engine" },
    icon: Library,
    href: "/settings#document-parsing",
    legacyOnly: true,
  },
  {
    key: "chat",
    label: { zh: "聊天", en: "Chat" },
    blurb: {
      zh: "工具、能力与附件",
      en: "Tools, capabilities, and attachments",
    },
    icon: MessagesSquare,
    href: "/settings#chat",
    children: CHAT_CHILDREN,
  },
  {
    key: "agents",
    label: { zh: "伙伴和智能体", en: "Partners & Agents" },
    blurb: {
      zh: "配置可在对话中调用的子智能体",
      en: "Configure the subagents you can call on in chat",
    },
    icon: Bot,
    href: "/settings#agents",
    children: AGENT_CHILDREN,
  },
  {
    key: "learner-profile",
    learnerOnly: true,
    label: { zh: "学习档案", en: "Learner profile" },
    blurb: {
      zh: "调整年龄、年级与讲解偏好。",
      en: "Adjust age, grade, and explanation preferences.",
    },
    icon: UserRound,
    href: "/settings#learner-profile",
  },
  {
    key: "guardian",
    guardianOnly: true,
    label: { zh: "监护管理", en: "Guardian" },
    blurb: {
      zh: "查看已授权学习者与学习材料。",
      en: "Review authorized learners and learning materials.",
    },
    icon: ShieldCheck,
    href: "/settings#guardian",
  },
  {
    key: "memory",
    label: { zh: "记忆", en: "Memory" },
    blurb: {
      zh: "分块、预算、去重与引用策略",
      en: "Chunking, budget, dedup, and reference policies",
    },
    icon: BrainCircuit,
    href: "/settings#memory",
  },
  {
    key: "about",
    label: { zh: "关于", en: "About" },
    blurb: {
      zh: "版本、更新与项目资源",
      en: "Version, updates, and project resources",
    },
    icon: Info,
    href: "/settings#about",
    legacyOnly: true,
  },
];

export const SETTINGS_HUB_HREF = "/settings";

/** The six pages the approved plan serves, in plan order. */
export const SETTINGS_PLAN_PAGES = [
  "general",
  "ai-models",
  "agents",
  "skills-tools",
  "me-privacy",
  "usage-status",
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
  // AI & Models: providers, models and keys.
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
  // Provider, model, keys and runtime tools all live on the AI agent page now.
  connections: "agent",
  llm: "agent",
  "task-models": "agent",
  embedding: "agent",
  search: "agent",
  voice: "agent",
  multimodal: "agent",
  tools: "agent",
  capabilities: "agent",
  attachments: "agent",
  "video-learning": "agent",
  usage: "agent",
  "agent-claude-code": "agent",
  "agent-codex": "agent",
  "agent-grok": "agent",
  "agent-antigravity": "agent",
  "agent-kimi": "agent",
  "agent-opencode": "agent",
  "agent-mimo": "agent",
  "agent-hermes": "agent",
  "agent-hermes-remote": "agent",
  "agent-openclaw": "agent",
  // Older names for the same pages.
  models: "agent",
  chat: "agent",
  agents: "agent",
  tts: "agent",
  stt: "agent",
  imagegen: "agent",
  videogen: "agent",
  image: "agent",
  video: "agent",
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
