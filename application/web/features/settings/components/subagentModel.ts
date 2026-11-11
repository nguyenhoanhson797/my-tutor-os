import type { SubagentBackendConfig } from "@/lib/subagents-api";

export type Lang = { zh: string; en: string };

/** The probe and settings reads must answer within this window or the page offers Retry. */
export const LOAD_TIMEOUT_MS = 12_000;

/** Machine codes the backend reports in `detail` when a backend is not usable. */
export const DETECTION_LABELS: Record<string, Lang> = {
  not_configured: { zh: "未配置", en: "Not configured" },
  key_missing: { zh: "缺少 API 密钥", en: "API key missing" },
  invalid_key_env: { zh: "密钥环境变量无效", en: "Invalid key variable" },
  unreachable: { zh: "无法连接", en: "Unreachable" },
  incompatible: { zh: "版本不兼容", en: "Incompatible" },
};

/**
 * Human label for a detection result. Known codes map to their label, an unknown
 * machine code reads "Unavailable", and free-text detail (a CLI's own message)
 * passes through unchanged.

/** Empty model/effort means "let the selected runtime decide". */
export const CUSTOM = "__custom__";

// Defaults mirror BackendConfig in mytutoros/services/subagent/config.py so the
// form shows the same starting state the backend would synthesize.
export const DEFAULTS: Required<
  Pick<
    SubagentBackendConfig,
    | "enabled"
    | "model"
    | "effort"
    | "system_prompt"
    | "permission_mode"
    | "sandbox"
    | "approval"
    | "network_access"
    | "ephemeral"
    | "auto_approve"
    | "thinking"
    | "forward_images"
  >
> = {
  enabled: true,
  model: "",
  effort: "",
  system_prompt: "",
  permission_mode: "bypassPermissions",
  sandbox: "workspace-write",
  approval: "never",
  network_access: false,
  ephemeral: false,
  auto_approve: true,
  thinking: true,
  forward_images: false,
};

/**
 * Which knobs each backend kind actually honors — the editor renders from this
 * table instead of per-kind branches. Mirrors what the Python backend reads:
 * e.g. Claude Code / Antigravity / Grok use `permission_mode`, only Codex has its
 * sandbox family, kimi/hermes/opencode/mimo take the `auto_approve` switch.
 */
type KindFeatures = {
  effort: boolean;
  systemPrompt: boolean;
  permissionMode: boolean;
  codexSandbox: boolean;
  autoApprove: boolean;
  thinking: boolean;
  forwardImages: boolean;
};

export const KIND_FEATURES: Record<string, KindFeatures> = {
  claude_code: {
    effort: true,
    systemPrompt: true,
    permissionMode: true,
    codexSandbox: false,
    autoApprove: false,
    thinking: false,
    forwardImages: true,
  },
  codex: {
    effort: true,
    systemPrompt: false,
    permissionMode: false,
    codexSandbox: true,
    autoApprove: false,
    thinking: false,
    forwardImages: true,
  },
  grok: {
    effort: true,
    systemPrompt: true,
    permissionMode: true,
    codexSandbox: false,
    autoApprove: false,
    thinking: false,
    forwardImages: false,
  },
  antigravity: {
    effort: true, // --effort low|medium|high
    systemPrompt: true,
    permissionMode: true, // permissive modes map onto --dangerously-skip-permissions
    codexSandbox: false,
    autoApprove: false,
    thinking: false,
    // Headless `agy` documents no attachment flag; images are named as paths
    // in the prompt for the agent's own file-reading tools instead.
    forwardImages: false,
  },
  kimi: {
    effort: false,
    systemPrompt: true,
    permissionMode: false,
    codexSandbox: false,
    autoApprove: true, // --yolo
    thinking: true, // --thinking / --no-thinking
    forwardImages: false, // no headless image input
  },
  opencode: {
    effort: true, // --variant
    systemPrompt: true,
    permissionMode: false,
    codexSandbox: false,
    autoApprove: true, // permission.asked replies
    thinking: false, // the event bus always streams reasoning
    forwardImages: true, // file parts on the server API
  },
  mimo: {
    effort: true,
    systemPrompt: true,
    permissionMode: false,
    codexSandbox: false,
    autoApprove: true,
    thinking: false,
    forwardImages: true,
  },
  hermes: {
    effort: true,
    systemPrompt: true,
    permissionMode: false,
    codexSandbox: false,
    autoApprove: true, // --yolo
    thinking: false,
    forwardImages: true, // --image
  },
  hermes_remote: {
    effort: true,
    systemPrompt: true,
    permissionMode: false,
    codexSandbox: false,
    autoApprove: true,
    thinking: false,
    forwardImages: false,
  },
  openclaw: {
    effort: true, // --thinking
    systemPrompt: true,
    permissionMode: false,
    codexSandbox: false,
    autoApprove: false,
    thinking: false,
    forwardImages: true, // local paths are named in the prompt
  },
};

export const FALLBACK_FEATURES: KindFeatures = KIND_FEATURES.claude_code;

export const DISPLAY_NAMES: Record<string, string> = {
  claude_code: "Claude Code",
  codex: "Codex",
  grok: "Grok CLI",
  kimi: "Kimi CLI",
  opencode: "opencode",
  mimo: "MiMo Code",
  hermes: "Hermes Agent",
  hermes_remote: "Hermes Agent (remote)",
  openclaw: "OpenClaw",
};

// Per-kind flavor for the system-prompt section: how the instruction reaches
// the agent (a real flag, a native prompt field, or a first-message prefix).
export const SYSTEM_PROMPT_HINT: Record<string, Lang> = {
  grok: {
    zh: "通过 Grok CLI 的 rules 参数传入额外教学或委派指令。",
    en: "Additional teaching or delegation instructions are passed through Grok CLI's rules option.",
  },
  claude_code: {
    zh: "追加到该智能体的系统提示（--append-system-prompt）。",
    en: "Appended to the agent's system prompt (--append-system-prompt).",
  },
  kimi: {
    zh: "Kimi CLI 没有系统提示 flag——该指令会前缀在每个新会话的第一条消息上。",
    en: "Kimi CLI has no system-prompt flag — the instruction is prefixed to each new session's first message.",
  },
  opencode: {
    zh: "通过服务器 API 的 system 字段注入到每个新会话。",
    en: "Injected into each new session via the server API's system field.",
  },
  mimo: {
    zh: "通过服务器 API 的 system 字段注入到每个新会话。",
    en: "Injected into each new session via the server API's system field.",
  },
  hermes: {
    zh: "Hermes 没有系统提示 flag——该指令会前缀在每个新会话的第一条消息上。",
    en: "Hermes has no system-prompt flag — the instruction is prefixed to each new session's first message.",
  },
  hermes_remote: {
    zh: "新会话（或远端会话已失效）时，通过 Hermes 网关 API 的 instructions 字段注入。",
    en: "Sent through the Hermes gateway API's instructions field for a fresh or expired session.",
  },
  openclaw: {
    zh: "该指令会前缀在每个新 OpenClaw session key 的第一条消息上。",
    en: "The instruction is prefixed to the first message for each new OpenClaw session key.",
  },
};

export const PERMISSION_MODES: { value: string; label: Lang }[] = [
  {
    value: "bypassPermissions",
    label: {
      zh: "绕过权限 · 全自主（推荐）",
      en: "Bypass permissions · autonomous (recommended)",
    },
  },
  {
    value: "acceptEdits",
    label: { zh: "自动接受编辑", en: "Accept edits automatically" },
  },
  {
    value: "default",
    label: { zh: "默认 · 可能等待确认", en: "Default · may wait for prompts" },
  },
  {
    value: "plan",
    label: { zh: "计划模式 · 只读", en: "Plan mode · read-only" },
  },
];

export const GROK_PERMISSION_MODES: { value: string; label: Lang }[] = [
  {
    value: "dontAsk",
    label: {
      zh: "不询问 · 拒绝需审批操作（默认）",
      en: "Don't ask · deny approval requests (default)",
    },
  },
  {
    value: "plan",
    label: { zh: "Plan（兼容模式）", en: "Plan (compatibility mode)" },
  },
  {
    value: "default",
    label: { zh: "默认权限", en: "Default permissions" },
  },
  {
    value: "acceptEdits",
    label: { zh: "自动接受编辑", en: "Accept edits automatically" },
  },
  {
    value: "auto",
    label: { zh: "自动评估权限", en: "Automatically evaluate permissions" },
  },
  {
    value: "bypassPermissions",
    label: { zh: "绕过权限", en: "Bypass permissions" },
  },
];

export function defaultsForKind(kind: string): typeof DEFAULTS {
  return kind === "grok"
    ? { ...DEFAULTS, permission_mode: "dontAsk" }
    : DEFAULTS;
}

export const SANDBOXES: { value: string; label: Lang }[] = [
  { value: "read-only", label: { zh: "只读", en: "Read-only" } },
  {
    value: "workspace-write",
    label: { zh: "工作目录可写（推荐）", en: "Workspace write (recommended)" },
  },
  { value: "danger-full-access", label: { zh: "完全访问", en: "Full access" } },
  {
    value: "bypass",
    label: { zh: "绕过沙箱与审批", en: "Bypass sandbox & approvals" },
  },
];

export const APPROVALS: { value: string; label: Lang }[] = [
  {
    value: "never",
    label: { zh: "从不询问（推荐）", en: "Never ask (recommended)" },
  },
  { value: "on-failure", label: { zh: "失败时询问", en: "On failure" } },
  { value: "on-request", label: { zh: "按需询问", en: "On request" } },
  {
    value: "untrusted",
    label: { zh: "不可信命令时询问", en: "Untrusted commands" },
  },
];

