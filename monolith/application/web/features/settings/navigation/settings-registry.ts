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
 * Settings information architecture: the leaf and category registry.
 *
 * Labels, icons, visibility and search metadata live here. Routing, the alias
 * map and persistence hints live in ./settings-nav, which re-exports this
 * module so existing navigation imports keep working.
 */

export type Lang = { zh: string; en: string };

export interface SettingsLeaf {
  key: string;
  href: string;
  /** Bilingual fallback for legacy leaves that never reach the rail. */
  label?: Lang;
  blurb?: Lang;
  /** Catalog key for a rail page; preferred over `label`/`blurb`. */
  labelKey?: string;
  blurbKey?: string;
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
  /** Bilingual fallback for legacy categories that never reach the rail. */
  label?: Lang;
  blurb?: Lang;
  /** Catalog key for a rail page; preferred over `label`/`blurb`. */
  labelKey?: string;
  blurbKey?: string;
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

/**
 * Rail text for every page that can appear in the settings rail, keyed by the
 * stable page id. The catalog keys are the source of truth; `labelKey` and
 * `blurbKey` are read by `settingsLabel`/`settingsBlurb` and collected by
 * `scripts/i18n_audit.mjs`, which treats those two field names as used keys.
 *
 * The five `ai-models`, `agents`, `skills-tools`, `me-privacy` and
 * `usage-status` entries name destinations the six-page plan has not built yet;
 * `learner-profile` and `guardian` are conditional leaves the access check
 * hides in the shipped runtime. All are listed now so their strings exist
 * before the pages and are covered by the seven-locale test from the start.
 */
export const SETTINGS_PAGE_TEXT = {  general: {
    labelKey: "settings.nav.general.label",
    blurbKey: "settings.nav.general.blurb",
  },
  agent: {
    labelKey: "settings.nav.agent.label",
    blurbKey: "settings.nav.agent.blurb",
  },
  memory: {
    labelKey: "settings.nav.memory.label",
    blurbKey: "settings.nav.memory.blurb",
  },
  "learner-profile": {
    labelKey: "settings.nav.learner-profile.label",
    blurbKey: "settings.nav.learner-profile.blurb",
  },
  guardian: {
    labelKey: "settings.nav.guardian.label",
    blurbKey: "settings.nav.guardian.blurb",
  },
  "ai-models": {
    labelKey: "settings.nav.ai-models.label",
    blurbKey: "settings.nav.ai-models.blurb",
  },
  agents: {
    labelKey: "settings.nav.agents.label",
    blurbKey: "settings.nav.agents.blurb",
  },
  "skills-tools": {
    labelKey: "settings.nav.skills-tools.label",
    blurbKey: "settings.nav.skills-tools.blurb",
  },
  "me-privacy": {
    labelKey: "settings.nav.me-privacy.label",
    blurbKey: "settings.nav.me-privacy.blurb",
  },
  "usage-status": {
    labelKey: "settings.nav.usage-status.label",
    blurbKey: "settings.nav.usage-status.blurb",
  },
  "usage-limits": {
    labelKey: "settings.nav.usage-limits.label",
    blurbKey: "settings.nav.usage-limits.blurb",
  },
} as const;

type SettingsTextEntry = {
  label?: Lang;
  blurb?: Lang;
  labelKey?: string;
  blurbKey?: string;
};

/** Rail label, translated from the catalog when a key is present. */
export function settingsLabel(
  entry: SettingsTextEntry,
  t: (key: string) => string,
  language: string,
): string {
  if (entry.labelKey) return t(entry.labelKey);
  if (!entry.label) return "";
  return language.toLowerCase().startsWith("zh") ? entry.label.zh : entry.label.en;
}

/** Rail tooltip text, translated from the catalog when a key is present. */
export function settingsBlurb(
  entry: SettingsTextEntry,
  t: (key: string) => string,
  language: string,
): string {
  if (entry.blurbKey) return t(entry.blurbKey);
  if (!entry.blurb) return "";
  return language.toLowerCase().startsWith("zh") ? entry.blurb.zh : entry.blurb.en;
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
    ...SETTINGS_PAGE_TEXT.agent,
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
    ...SETTINGS_PAGE_TEXT["learner-profile"],
    icon: UserRound,
    href: "/settings#learner-profile",
  },
  {
    key: "guardian",
    guardianOnly: true,
    ...SETTINGS_PAGE_TEXT.guardian,
    icon: ShieldCheck,
    href: "/settings#guardian",
  },
  {
    key: "memory",
    ...SETTINGS_PAGE_TEXT.memory,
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
