"use client";

import { useCallback, useId, useState } from "react";

import { SettingsPageHeader } from "@/features/settings/components/shared";
import { Select, type SelectProps } from "@/shared/ui/antd";
import { Button, InlineAlert } from "@/shared/ui";
import { Loader2 } from "lucide-react";

import { syncBackendOptions } from "@/lib/subagents-api";
import type { Lang } from "../model/subagentModel";

/** Machine codes the backend reports in `detail` when a backend is not usable. */
const DETECTION_LABELS: Record<string, Lang> = {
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
 */
export function detectionLabel(code: string, zh: boolean): string {
  const known = DETECTION_LABELS[code];
  if (known) return zh ? known.zh : known.en;
  if (/^[a-z][a-z0-9_]*$/.test(code)) return zh ? "不可用" : "Unavailable";
  return code;
}

/**
 * Kit Select with a name for assistive tech: a visually hidden label is tied to
 * the combobox by id, so the control keeps the name the native select had.
 */
export function NamedSelect({
  name,
  ...props
}: SelectProps & { name: string }) {
  const id = useId();
  return (
    <>
      <label htmlFor={id} className="sr-only">
        {name}
      </label>
      <Select id={id} {...props} />
    </>
  );
}

export function formatTs(value: string, zh: boolean): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString(zh ? "zh-CN" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}
export function SubagentIntro({
  displayName,
  isRemote,
  loading,
  loadFailed,
  error,
  retry,
  tr,
}: {
  displayName: string;
  isRemote: boolean;
  loading: boolean;
  loadFailed: boolean;
  error: string | null;
  retry: () => void;
  tr: (label: Lang) => string;
}) {
  return (
    <>
      <SettingsPageHeader
        title={displayName}
        description={
          isRemote
            ? tr({
                zh: "配置 MyTutorOS 通过 HTTP 调用的远程 Hermes 网关、模型与运行参数。",
                en: "Configure the remote Hermes gateway, model, and run parameters MyTutorOS uses over HTTP.",
              })
            : tr({
                zh: `MyTutorOS 通过 consult_subagent 调用本机 ${displayName} 时使用的模型、推理强度与运行参数。设置后即覆盖 CLI 的默认值；留空表示沿用 CLI 默认。`,
                en: `Model, reasoning effort, and run parameters MyTutorOS drives the local ${displayName} with when consulting it. These override the CLI defaults; leave blank to keep the CLI's own default.`,
              })
        }
      />

      {loading && (
        <div className="flex items-center gap-2 text-size-compact text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {tr({ zh: "加载中…", en: "Loading…" })}
        </div>
      )}

      {!loading && loadFailed && (
        <InlineAlert
          tone="danger"
          className="mb-5"
          action={
            <Button size="sm" variant="secondary" onClick={retry}>
              {tr({ zh: "重试", en: "Retry" })}
            </Button>
          }
        >
          {tr({
            zh: "未能加载智能体设置。",
            en: "The agent settings did not load.",
          })}
        </InlineAlert>
      )}

      {!loading && error && (
        <div className="mb-5 rounded-card border border-destructive/30 bg-destructive-surface px-4 py-3 text-size-compact text-destructive-soft-foreground">
          {error}
        </div>
      )}

    </>
  );
}


export function useSubagentSync(
  kind: string,
  setOptions: (options: Awaited<ReturnType<typeof syncBackendOptions>>) => void,
  setError: (message: string | null) => void,
) {
  const [syncing, setSyncing] = useState(false);
  const sync = useCallback(async () => {
    setSyncing(true);
    setError(null);
    try {
      setOptions(await syncBackendOptions(kind));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  }, [kind, setError, setOptions]);
  return { syncing, sync };
}

export function useSubagentRetry(
  load: () => void,
  setLoading: (value: boolean) => void,
  setLoadFailed: (value: boolean) => void,
) {
  return useCallback(() => {
    setLoading(true);
    setLoadFailed(false);
    void load();
  }, [load, setLoadFailed, setLoading]);
}
