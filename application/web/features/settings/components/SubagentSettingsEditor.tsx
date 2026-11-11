"use client";
import { useSettings } from "@/features/settings/store/SettingsStore";
import { useStagedSettings } from "@/features/settings/store/useStagedSettings";
import {
  createElement,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import { CheckCircle2, Loader2, RefreshCw, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  SettingRow,
  SettingSection,
  SettingsPageHeader,
  inputClass,
} from "@/features/settings/components/shared";
import { Toggle } from "@/features/settings/components/Toggle";
import { agentGlyph } from "@/features/settings/components/agent-icons";
import {
  getBackendOptions,
  getSubagentSettings,
  type SubagentBackendConfig,
  type SubagentBackendOptions,
} from "@/lib/subagents-api";
import { Select, type SelectProps } from "@/shared/ui/antd";
import { Button, InlineAlert } from "@/shared/ui";

import { SubagentIntro } from "./SubagentParts";
import {
  CUSTOM,
  DEFAULTS,
  SYSTEM_PROMPT_HINT,
  DISPLAY_NAMES,
  FALLBACK_FEATURES,
  GROK_PERMISSION_MODES,
  KIND_FEATURES,
  LOAD_TIMEOUT_MS,
  PERMISSION_MODES,
  SANDBOXES,
  APPROVALS,
  defaultsForKind,
  type Lang,
} from "./subagentModel";
import { detectionLabel, formatTs, NamedSelect, useSubagentRetry, useSubagentSync } from "./SubagentParts";
export function SubagentSettingsEditor({ kind }: { kind: string }) {
  const { i18n } = useTranslation();
  const zh = i18n.language?.toLowerCase().startsWith("zh");
  const tr = useCallback((l: Lang) => (zh ? l.zh : l.en), [zh]);

  const [options, setOptions] = useState<SubagentBackendOptions | null>(null);
  const [liveConfig, setLiveConfig] = useState<SubagentBackendConfig>({
    ...defaultsForKind(kind),
  });
  const [config, setConfig] = useStagedSettings(`subagent:${kind}`, liveConfig, setLiveConfig);
  const [customModel, setCustomModel] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const { applying: busy, draftRevision } = useSettings();
  const [error, setError] = useState<string | null>(null);

  const glyph = agentGlyph(kind);

  const fetchOptions = useCallback(async () => {
    const all = await getBackendOptions();
    return all.find((o) => o.kind === kind) ?? null;
  }, [kind]);

  // State is written only from the promise callbacks, so the load can run
  // from the effect below. A stalled probe must not hold the page on "Loading":
  // after LOAD_TIMEOUT_MS the race settles and the page offers Retry.
  const load = useCallback(() => {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), LOAD_TIMEOUT_MS);
    const expired = new Promise<never>((_, reject) => {
      timeout.signal.addEventListener(
        "abort",
        () => reject(new Error("Agent settings timed out")),
        { once: true },
      );
    });
    return Promise.race([
      Promise.all([
        fetchOptions(),
        // An editor must show what is stored, never a cached copy.
        getSubagentSettings({ force: true }),
      ]),
      expired,
    ])
      .then(([opts, settings]) => {
        setLoadFailed(false);
        setError(null);
        setOptions(opts);
        const stored = settings.backends?.[kind] ?? {};
        setLiveConfig({ ...defaultsForKind(kind), ...stored });
      })
      .catch(() => {
        setLoadFailed(true);
      })
      .finally(() => {
        clearTimeout(timer);
        setLoading(false);
      });
  }, [fetchOptions, kind]);

  useEffect(() => {
    void load();
  }, [load, draftRevision]);

  const retry = useSubagentRetry(load, setLoading, setLoadFailed);

  const { syncing, sync } = useSubagentSync(kind, setOptions, setError);

  const save = useCallback(async (patch: Partial<SubagentBackendConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, [setConfig]);

  const features = KIND_FEATURES[kind] ?? FALLBACK_FEATURES;
  const isRemote = kind === "hermes_remote";
  const isGrok = kind === "grok";
  const permissionModes = isGrok ? GROK_PERMISSION_MODES : PERMISSION_MODES;
  const knownSlugs = useMemo(
    () => new Set((options?.models ?? []).map((m) => m.slug)),
    [options],
  );
  const showCustomModel =
    customModel || (config.model !== "" && !knownSlugs.has(config.model ?? ""));

  // Effort choices: per-model when the catalog carries each model's levels
  // (Codex, opencode family), else the backend's union (Claude Code). Falls
  // back to the union when the chosen model isn't a known slug.
  const effortChoices = useMemo(() => {
    if (config.model && knownSlugs.has(config.model)) {
      const m = options?.models.find((x) => x.slug === config.model);
      if (m?.efforts?.length) return m.efforts;
    }
    return options?.efforts ?? [];
  }, [config.model, knownSlugs, options]);

  const onModelSelect = useCallback(
    (value: string) => {
      if (value === CUSTOM) {
        setCustomModel(true);
        return;
      }
      setCustomModel(false);
      // Reset an effort the newly chosen model doesn't support.
      const m = options?.models.find((x) => x.slug === value);
      const patch: Partial<SubagentBackendConfig> = { model: value };
      if (
        config.effort &&
        m?.efforts?.length &&
        !m.efforts.includes(config.effort)
      ) {
        patch.effort = "";
      }
      void save(patch);
    },
    [options, config.effort, save],
  );

  const displayName = options?.display_name ?? DISPLAY_NAMES[kind] ?? kind;

  return (
    <div>
      <SubagentIntro
        displayName={displayName}
        isRemote={isRemote}
        loading={loading}
        loadFailed={loadFailed}
        error={error}
        retry={retry}
        tr={tr}
      />


      {!loading && options && (
        <>
          {/* Availability + sync. The model/effort lists change over time, so
              the user can re-pull them on demand. */}
          <SettingSection
            title={tr({ zh: "连接与同步", en: "Connection & sync" })}
            description={
              isRemote
                ? tr({
                    zh: "检查已配置网关的连通性与认证状态。",
                    en: "Check connectivity and authentication for the configured gateway.",
                  })
                : isGrok
                  ? tr({
                      zh: "检测后端环境中的 Grok CLI。模型和推理强度可留空使用 CLI 默认值，或手动填写。",
                      en: "Detect Grok CLI in the backend environment. Leave model and reasoning effort blank for CLI defaults, or enter them manually.",
                    })
                  : tr({
                      zh: "供应商会不定期增删模型与推理档位——随时点同步即可重新拉取最新列表。",
                      en: "Vendors add and retire models and effort levels over time — sync any time to re-pull the latest lists.",
                    })
            }
          >
            <SettingRow
              title={
                isRemote
                  ? tr({ zh: "网关状态", en: "Gateway status" })
                  : tr({ zh: "本机状态", en: "On this machine" })
              }
              description={
                options.available
                  ? options.version
                  : options.detail
                    ? detectionLabel(options.detail, zh)
                    : tr({
                        zh: "未在 PATH 上找到该 CLI。",
                        en: "CLI not found on PATH.",
                      })
              }
              control={
                <span
                  className={`inline-flex items-center gap-1.5 text-size-xs ${
                    options.available
                      ? "text-success"
                      : "text-warning"
                  }`}
                >
                  {glyph ? createElement(glyph, { size: 15 }) : null}
                  {options.available ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  {options.available
                    ? isRemote
                      ? tr({ zh: "可连接", en: "Reachable" })
                      : tr({ zh: "已安装", en: "Installed" })
                    : isRemote
                      ? tr({ zh: "不可用", en: "Unavailable" })
                      : tr({ zh: "未检测到", en: "Not detected" })}
                </span>
              }
            />
            <SettingRow
              title={tr({ zh: "模型列表", en: "Model list" })}
              description={
                isGrok
                  ? tr({
                      zh: "不预设模型列表；请填写当前 Grok CLI 支持的模型名。同步仅重新检测 CLI。",
                      en: "No model catalog is assumed. Enter a model supported by your Grok CLI; sync only detects the CLI again.",
                    })
                  : options.synced_at
                    ? tr({
                        zh: `上次同步：${formatTs(options.synced_at, zh)}`,
                        en: `Last synced: ${formatTs(options.synced_at, zh)}`,
                      })
                    : isRemote
                      ? tr({
                          zh: "远程网关当前不提供模型枚举；可以留空使用网关默认值，或手动填写模型名。",
                          en: "The remote gateway does not currently enumerate models here; use its default or enter a model name manually.",
                        })
                      : tr({
                          zh: "该 CLI 无可枚举的模型接口，下方为常用别名，可自定义任意模型名。",
                          en: "This CLI has no model-list API; below are the common aliases, and any model name is accepted.",
                        })
              }
              control={
                isRemote ? (
                  <span className="text-size-xs text-muted-foreground">
                    {tr({ zh: "网关模型由服务端提供", en: "Gateway models are server-managed" })}
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => void sync()}
                    className="inline-flex items-center gap-1.5 rounded-control border border-border px-2.5 py-1.5 text-size-xs font-label text-foreground transition-colors hover:border-foreground/40 disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`}
                    />
                    {tr({ zh: "同步", en: "Sync" })}
                  </button>
                )
              }
            />
          </SettingSection>

          {isRemote && (
            <SettingSection
              title={tr({ zh: "远程网关", en: "Remote gateway" })}
              description={tr({
                zh: "密钥只从环境变量读取；这里仅保存变量名，不保存密钥值。",
                en: "The bearer is read only from the environment; this stores the variable name, never the secret.",
              })}
            >
              <SettingRow
                title={tr({ zh: "网关 URL", en: "Gateway URL" })}
                control={
                  <input
                    className={`${inputClass} w-field`}
                    disabled={busy}
                    value={config.base_url ?? ""}
                    placeholder={tr({
                      zh: "例如：http://hermes-uni:8642",
                      en: "e.g. http://hermes-uni:8642",
                    })}
                    onChange={(e) => setConfig((p) => ({ ...p, base_url: e.target.value }))}
                    onBlur={(e) => void save({ base_url: e.target.value.trim() })}
                  />
                }
              />
              <SettingRow
                title={tr({ zh: "密钥环境变量", en: "API key environment variable" })}
                control={
                  <input
                    className={`${inputClass} w-field`}
                    disabled={busy}
                    value={config.api_key_env ?? "MYTUTOROS_HERMES_REMOTE_API_KEY"}
                    onChange={(e) => setConfig((p) => ({ ...p, api_key_env: e.target.value }))}
                    onBlur={(e) => void save({ api_key_env: e.target.value.trim() })}
                  />
                }
              />
              <SettingRow
                title={tr({ zh: "配置 profile", en: "Profile label" })}
                description={tr({
                  zh: "仅作部署标识，不会把密钥写入设置。",
                  en: "Informational deployment label; it never stores a key.",
                })}
                control={
                  <input
                    className={`${inputClass} w-field`}
                    disabled={busy}
                    value={config.profile ?? ""}
                    onChange={(e) => setConfig((p) => ({ ...p, profile: e.target.value }))}
                    onBlur={(e) => void save({ profile: e.target.value.trim() })}
                  />
                }
              />
              <SettingRow
                title={tr({ zh: "空闲超时（秒）", en: "Idle timeout (seconds)" })}
                control={
                  <input
                    className={`${inputClass} w-field`}
                    disabled={busy}
                    type="number"
                    min={1}
                    max={86400}
                    value={config.idle_timeout_seconds ?? 600}
                    onChange={(e) =>
                      setConfig((p) => ({
                        ...p,
                        idle_timeout_seconds: Number.parseInt(e.target.value, 10),
                      }))
                    }
                    onBlur={(e) =>
                      void save({ idle_timeout_seconds: Number.parseInt(e.target.value, 10) })
                    }
                  />
                }
              />
            </SettingSection>
          )}

          <SettingSection
            title={tr({ zh: "模型", en: "Model" })}
            description={tr({
              zh: "MyTutorOS 调用该智能体时使用的模型与推理强度。",
              en: "The model and reasoning effort MyTutorOS consults this agent with.",
            })}
          >
            <SettingRow
              title={tr({ zh: "启用", en: "Enabled" })}
              description={
                options.available === false
                  ? tr(
                      isRemote
                        ? { zh: "连接网关后即可启用该智能体。", en: "Reach the gateway to enable this agent." }
                        : { zh: "安装 CLI 后即可启用该智能体。", en: "Install the CLI to enable this agent." },
                    )
                  : tr({
                      zh: "关闭后，MyTutorOS 不会在对话中调用该智能体。",
                      en: "When off, MyTutorOS won't consult this agent in chat.",
                    })
              }
              control={
                <Toggle
                  checked={config.enabled !== false}
                  disabled={busy || options.available === false}
                  label={tr({ zh: "启用", en: "Enabled" })}
                  onChange={(v) => void save({ enabled: v })}
                />
              }
            />
            <SettingRow
              title={tr({ zh: "模型", en: "Model" })}
              control={
                <div className="flex w-field flex-col items-end gap-2">
                  <NamedSelect
                    name={tr({ zh: "模型", en: "Model" })}
                    className="w-full"
                    disabled={busy}
                    value={showCustomModel ? CUSTOM : (config.model ?? "")}
                    onChange={(v) => onModelSelect(String(v))}
                    options={[
                      {
                        value: "",
                        label: isRemote
                          ? tr({ zh: "网关默认", en: "Gateway default" })
                          : tr({ zh: "CLI 默认", en: "CLI default" }),
                      },
                      ...options.models.map((m) => ({
                        value: m.slug,
                        label: m.display_name,
                      })),
                      ...(options.allow_custom_model
                        ? [
                            {
                              value: CUSTOM,
                              label: tr({ zh: "自定义…", en: "Custom…" }),
                            },
                          ]
                        : []),
                    ]}
                  />
                  {showCustomModel && (
                    <input
                      aria-label={tr({ zh: "自定义模型", en: "Custom model" })}
                      className={inputClass}
                      disabled={busy}
                      placeholder={tr({
                        zh: "输入模型名",
                        en: "Enter a model name",
                      })}
                      value={config.model ?? ""}
                      onChange={(e) =>
                        setConfig((p) => ({ ...p, model: e.target.value }))
                      }
                      onBlur={(e) =>
                        void save({ model: e.target.value.trim() })
                      }
                    />
                  )}
                </div>
              }
            />
            {features.effort && (
              <SettingRow
                title={tr({ zh: "推理强度", en: "Reasoning effort" })}
                control={
                  isGrok ? (
                    <input
                      aria-label={tr({
                        zh: "推理强度",
                        en: "Reasoning effort",
                      })}
                      className={`${inputClass} w-field`}
                      disabled={busy}
                      placeholder={tr({
                        zh: "留空使用 CLI 默认值",
                        en: "Blank uses CLI default",
                      })}
                      value={config.effort ?? ""}
                      onChange={(e) =>
                        setConfig((p) => ({ ...p, effort: e.target.value }))
                      }
                      onBlur={(e) =>
                        void save({ effort: e.target.value.trim() })
                      }
                    />
                  ) : (
                    <NamedSelect
                      name={tr({ zh: "推理强度", en: "Reasoning effort" })}
                      className="w-field"
                      disabled={busy || effortChoices.length === 0}
                      value={config.effort ?? ""}
                      onChange={(v) => void save({ effort: String(v) })}
                      options={[
                        {
                          value: "",
                          label: isRemote
                            ? tr({ zh: "网关默认", en: "Gateway default" })
                            : tr({ zh: "CLI 默认", en: "CLI default" }),
                        },
                        ...effortChoices.map((eff) => ({
                          value: eff,
                          label: eff,
                        })),
                      ]}
                    />
                  )
                }
              />
            )}
          </SettingSection>

          {features.systemPrompt && (
            <SettingSection
              title={tr({ zh: "系统提示", en: "System prompt" })}
              description={`${tr(
                SYSTEM_PROMPT_HINT[kind] ?? SYSTEM_PROMPT_HINT.claude_code,
              )} ${tr({
                zh: "留空则使用 MyTutorOS 的默认委派提示。",
                en: "Blank uses MyTutorOS's default delegate instruction.",
              })}`}
            >
              <div className="py-4">
                <textarea
                  aria-label={tr({ zh: "系统提示", en: "System prompt" })}
                  className={`${inputClass} min-h-settings-textarea resize-y leading-relaxed`}
                  disabled={busy}
                  placeholder={tr({
                    zh: "（留空使用默认委派提示）",
                    en: "(blank uses the default delegate instruction)",
                  })}
                  value={config.system_prompt ?? ""}
                  onChange={(e) =>
                    setConfig((p) => ({ ...p, system_prompt: e.target.value }))
                  }
                  onBlur={(e) => void save({ system_prompt: e.target.value })}
                />
              </div>
            </SettingSection>
          )}

          <SettingSection
            title={tr({ zh: "运行参数", en: "Run parameters" })}
            description={tr({
              zh: "MyTutorOS 无人值守地驱动该智能体——默认值确保它不会卡在等待确认上。",
              en: "MyTutorOS drives the agent unattended — the defaults ensure it never stalls waiting for an approval prompt.",
            })}
          >
            {features.permissionMode && (
              <SettingRow
                title={tr({ zh: "权限模式", en: "Permission mode" })}
                description={
                  isGrok
                    ? tr({
                        zh: "默认 dontAsk 会拒绝需审批的操作。其它模式遵循 Grok CLI 权限规则；无人值守运行无法回答交互审批。",
                        en: "The default dontAsk mode denies operations that need approval. Other modes follow Grok CLI permissions; unattended runs cannot answer interactive prompts.",
                      })
                    : tr({
                        zh: "非「绕过权限」的模式可能让无人值守的运行卡住等待确认。",
                        en: "Modes other than bypass may stall an unattended run waiting for a prompt.",
                      })
                }
                control={
                  <NamedSelect
                    name={tr({ zh: "权限模式", en: "Permission mode" })}
                    className="w-field"
                    disabled={busy}
                    value={
                      config.permission_mode ??
                      defaultsForKind(kind).permission_mode
                    }
                    onChange={(v) =>
                      void save({ permission_mode: String(v) })
                    }
                    options={permissionModes.map((o) => ({
                      value: o.value,
                      label: tr(o.label),
                    }))}
                  />
                }
              />
            )}

            {features.autoApprove && (
              <SettingRow
                title={tr({ zh: "自动批准", en: "Auto-approve" })}
                description={tr({
                  zh: "自动批准该智能体的权限请求。关闭后请求将被拒绝——无人值守运行无法交互确认。",
                  en: "Approve the agent's permission asks automatically. When off they are rejected — an unattended run can't confirm interactively.",
                })}
                control={
                  <Toggle
                    checked={config.auto_approve !== false}
                    disabled={busy}
                    label={tr({ zh: "自动批准", en: "Auto-approve" })}
                    onChange={(v) => void save({ auto_approve: v })}
                  />
                }
              />
            )}

            {features.thinking && (
              <SettingRow
                title={tr({ zh: "思考过程", en: "Thinking" })}
                description={tr({
                  zh: "流式展示模型的思考过程（--thinking）。",
                  en: "Stream the model's thinking (--thinking).",
                })}
                control={
                  <Toggle
                    checked={config.thinking !== false}
                    disabled={busy}
                    label={tr({ zh: "思考过程", en: "Thinking" })}
                    onChange={(v) => void save({ thinking: v })}
                  />
                }
              />
            )}

            {features.codexSandbox && (
              <>
                <SettingRow
                  title={tr({ zh: "沙箱", en: "Sandbox" })}
                  control={
                    <NamedSelect
                      name={tr({ zh: "沙箱", en: "Sandbox" })}
                      className="w-field"
                      disabled={busy}
                      value={config.sandbox ?? DEFAULTS.sandbox}
                      onChange={(v) => void save({ sandbox: String(v) })}
                      options={SANDBOXES.map((o) => ({
                        value: o.value,
                        label: tr(o.label),
                      }))}
                    />
                  }
                />
                <SettingRow
                  title={tr({ zh: "审批策略", en: "Approval policy" })}
                  description={tr({
                    zh: "非「从不询问」可能让无人值守的运行卡住。",
                    en: "Anything but never may stall an unattended run.",
                  })}
                  control={
                    <NamedSelect
                      name={tr({ zh: "审批策略", en: "Approval policy" })}
                      className="w-field"
                      disabled={busy}
                      value={config.approval ?? DEFAULTS.approval}
                      onChange={(v) => void save({ approval: String(v) })}
                      options={APPROVALS.map((o) => ({
                        value: o.value,
                        label: tr(o.label),
                      }))}
                    />
                  }
                />
                <SettingRow
                  title={tr({ zh: "命令联网", en: "Command network access" })}
                  description={tr({
                    zh: "允许模型运行的 shell 命令访问网络（工作目录可写模式默认离线）。内置 web search 不受影响。",
                    en: "Let the model's shell commands reach the network (workspace-write is offline by default). The built-in web search is unaffected.",
                  })}
                  control={
                    <Toggle
                      checked={Boolean(config.network_access)}
                      disabled={busy}
                      label={tr({ zh: "命令联网", en: "Command network access" })}
                      onChange={(v) => void save({ network_access: v })}
                    />
                  }
                />
                <SettingRow
                  title={tr({ zh: "临时会话", en: "Ephemeral session" })}
                  description={tr({
                    zh: "不在 ~/.codex/sessions 下持久化本次会话。",
                    en: "Don't persist the session under ~/.codex/sessions.",
                  })}
                  control={
                    <Toggle
                      checked={Boolean(config.ephemeral)}
                      disabled={busy}
                      label={tr({ zh: "临时会话", en: "Ephemeral session" })}
                      onChange={(v) => void save({ ephemeral: v })}
                    />
                  }
                />
              </>
            )}

            {features.forwardImages && (
              <SettingRow
                title={tr({ zh: "转发图片", en: "Forward images" })}
                description={tr({
                  zh: "允许 MyTutorOS 把本轮对话中的图片附件转发给该智能体。",
                  en: "Let MyTutorOS forward image attachments from the chat turn to this agent.",
                })}
                control={
                  <Toggle
                    checked={Boolean(config.forward_images)}
                    disabled={busy}
                    label={tr({ zh: "转发图片", en: "Forward images" })}
                    onChange={(v) => void save({ forward_images: v })}
                  />
                }
              />
            )}
          </SettingSection>
        </>
      )}
    </div>
  );
}

export default SubagentSettingsEditor;