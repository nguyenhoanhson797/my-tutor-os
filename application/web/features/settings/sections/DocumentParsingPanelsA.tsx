"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { apiFetch, apiUrl } from "@/lib/api";
import {
  SettingRow,
  SettingSection,
  inputClass,
} from "@/features/settings/components/shared";
import { fieldClass } from "@/shared/ui";
import { Toggle } from "@/features/settings/components/Toggle";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";

import {
  JobButton,
  JobLog,
  ModelDownloadRow,
  NotInstalledSection,
  ReadinessNotice,
  useBackgroundJob,
} from "./DocumentParsingParts";
import type { Readiness } from "./documentParsingTypes";

const DOCLING_MODES = ["local", "remote"] as const;
const DEFAULT_DOCLING_URL = "http://localhost:5001";
const TOKEN_MASK = "••••••••••••";

export function DoclingPanel({
  slice,
  readiness,
  available,
  busy,
  tokenSet,
  onInstalled,
  onSave,
}: {
  slice: Record<string, unknown>;
  readiness?: Readiness;
  available: boolean;
  busy: boolean;
  tokenSet: boolean;
  onInstalled: () => void;
  onSave: (patch: Record<string, unknown>) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const mode =
    slice.mode === "remote"
      ? "remote"
      : slice.mode === "local"
        ? "local"
        : "local";
  const isRemote = mode === "remote";
  const doOcr = Boolean(slice.do_ocr);
  const doTables = slice.do_table_structure !== false;
  const allowDownload = Boolean(slice.allow_local_model_download);

  const remoteDraft = { url: String(slice.api_base_url ?? "") };
  const tokenDraft = String(slice.api_token ?? "");
  const tokenTouched = slice.api_token !== undefined;
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  async function testConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const body: Record<string, unknown> = {
        api_base_url: remoteDraft.url.trim() || DEFAULT_DOCLING_URL,
      };
      if (tokenTouched) body.api_token = tokenDraft;
      const response = await apiFetch(
        apiUrl("/api/settings/document-parsing/docling/test"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        detail?: string;
      };
      if (!response.ok) {
        setTestResult({
          ok: false,
          message: data.detail || t("Connection test failed."),
        });
        return;
      }
      setTestResult({
        ok: Boolean(data.ok),
        message:
          data.message ||
          (data.ok ? t("Ready to parse.") : t("Connection test failed.")),
      });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  }

  const notInstalled = !available && !isRemote;

  return (
    <>
      <SettingSection
        title={t("Docling backend")}
        description={t(
          "Choose where parsing runs: the in-process docling package (local) or a Docling Serve server (remote).",
        )}
      >
        <SettingRow
          title={t("Mode")}
          description={
            isRemote
              ? t(
                  "Documents are sent to a Docling Serve server for conversion.",
                )
              : t(
                  "Parsing runs on this machine using the installed docling package.",
                )
          }
          control={
            <div className="inline-flex rounded-control border border-border p-0.5">
              {DOCLING_MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (m !== mode) {
                      onSave({ mode: m });
                      setTestResult(null);
                    }
                  }}
                  className={`rounded-control px-3 py-1 text-size-xs font-label transition-colors disabled:opacity-40 ${
                    mode === m
                      ? "bg-ink text-ink-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {m === "local" ? t("Local") : t("Remote server")}
                </button>
              ))}
            </div>
          }
        />
      </SettingSection>

      {isRemote && (
        <SettingSection
          title={t("Remote server")}
          description={t(
            "Point at a Docling Serve server (e.g. `docling serve` or the docker image). No local docling install or models needed.",
          )}
        >
          <SettingRow
            title={t("Server base URL")}
            control={
              <input
                className={`${inputClass} w-field max-w-field-vw font-mono text-size-xs`}
                placeholder={DEFAULT_DOCLING_URL}
                value={remoteDraft.url}
                onChange={(e) => {
                  void onSave({ api_base_url: e.target.value });
                  setTestResult(null);
                }}
              />
            }
          />
          <SettingRow
            title={t("API key")}
            description={
              tokenSet
                ? t(
                    "A key is saved. Type to replace it; leave blank to keep it.",
                  )
                : t(
                    "Optional. Sent as the X-Api-Key header for a secured server.",
                  )
            }
            control={
              <input
                type="password"
                className={`${inputClass} w-field max-w-field-vw`}
                placeholder={tokenSet ? TOKEN_MASK : t("Optional API key")}
                value={tokenDraft}
                onChange={(e) => {
                  void onSave({ api_token: e.target.value });
                }}
              />
            }
          />
          <SettingRow
            title={t("Test connection")}
            description={t("Pings the server health + version endpoints.")}
            control={
              <div className="flex items-center gap-3">
                {testResult && (
                  <span
                    className={`inline-flex max-w-field-vw-tight items-center gap-1 text-size-xs ${
                      testResult.ok
                        ? "text-success"
                        : "text-destructive"
                    }`}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {testResult.message}
                  </span>
                )}
                <button
                  type="button"
                  onClick={testConnection}
                  disabled={testing || busy}
                  className="inline-flex items-center gap-1.5 rounded-control border border-border px-3 py-1.5 text-size-xs font-label text-foreground transition-opacity hover:opacity-80 disabled:opacity-40"
                >
                  {testing && <Loader2 className="h-3 w-3 animate-spin" />}
                  {t("Test")}
                </button>

              </div>
            }
          />
          <div className="px-1 pb-4">
            <span className="text-size-xs text-muted-foreground">
              {t(
                  "Apply pending settings using the bar below.",
                )}
            </span>
          </div>
        </SettingSection>
      )}

      {isRemote && (
        <SettingSection
          title={t("Parsing options")}
          description={t("Forwarded to the Docling server for each document.")}
        >
          <SettingRow
            title={t("Recognize tables")}
            control={
              <Toggle
                checked={doTables}
                label={t("Recognize tables")}
                disabled={busy}
                onChange={(v) => onSave({ do_table_structure: v })}
              />
            }
          />
          <SettingRow
            title={t("OCR scanned pages")}
            description={t("Slower; enable for image-only PDFs.")}
            control={
              <Toggle
                checked={doOcr}
                label={t("OCR scanned pages")}
                disabled={busy}
                onChange={(v) => onSave({ do_ocr: v })}
              />
            }
          />
        </SettingSection>
      )}

      {!isRemote && notInstalled && (
        <NotInstalledSection
          engineId="docling"
          title={t("Docling (local)")}
          onInstalled={onInstalled}
        />
      )}

      {!isRemote && !notInstalled && (
        <SettingSection
          title={t("Docling (local)")}
          description={t(
            "Structured conversion of PDF/Office/HTML/images. Downloads layout/table models on first run.",
          )}
        >
          <ReadinessNotice readiness={readiness} />
          {readiness && !readiness.ready && (
            <ModelDownloadRow
              engineId="docling"
              title={t("Docling")}
              onDownloaded={onInstalled}
            />
          )}
          <SettingRow
            title={t("Allow automatic model download")}
            description={t(
              "Off by default. When off, parsing fails with guidance instead of silently downloading models. Or pre-fetch with `docling-tools models download`.",
            )}
            control={
              <Toggle
                checked={allowDownload}
                label={t("Allow automatic model download")}
                disabled={busy}
                onChange={(v) => onSave({ allow_local_model_download: v })}
              />
            }
          />
          <SettingRow
            title={t("Recognize tables")}
            control={
              <Toggle
                checked={doTables}
                label={t("Recognize tables")}
                disabled={busy}
                onChange={(v) => onSave({ do_table_structure: v })}
              />
            }
          />
          <SettingRow
            title={t("OCR scanned pages")}
            description={t("Slower; enable for image-only PDFs.")}
            control={
              <Toggle
                checked={doOcr}
                label={t("OCR scanned pages")}
                disabled={busy}
                onChange={(v) => onSave({ do_ocr: v })}
              />
            }
          />
        </SettingSection>
      )}
    </>
  );
}

const DEFAULT_TIKA_URL = "http://localhost:9998";

export function TikaPanel({
  slice,
  readiness,
  busy,
  onSave,
}: {
  slice: Record<string, unknown>;
  readiness?: Readiness;
  busy: boolean;
  onSave: (patch: Record<string, unknown>) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const draftUrl = String(slice.server_url ?? "");
  const setDraftUrl = (server_url: string) => { void onSave({ server_url }); };
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  async function testConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const response = await apiFetch(
        apiUrl("/api/settings/document-parsing/tika/test"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            server_url: draftUrl.trim() || DEFAULT_TIKA_URL,
          }),
        },
      );
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        detail?: string;
      };
      if (!response.ok) {
        setTestResult({
          ok: false,
          message: data.detail || t("Connection test failed."),
        });
        return;
      }
      setTestResult({
        ok: Boolean(data.ok),
        message:
          data.message ||
          (data.ok ? t("Ready to parse.") : t("Connection test failed.")),
      });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  }

  return (
    <SettingSection
      title={t("Tika")}
      description={t(
        "Point at an Apache Tika server (e.g. the apache/tika docker image). No local install or models needed.",
      )}
    >
      <ReadinessNotice readiness={readiness} />
      <SettingRow
        title={t("Server base URL")}
        control={
          <input
            className={`${inputClass} w-field max-w-field-vw font-mono text-size-xs`}
            placeholder={DEFAULT_TIKA_URL}
            value={draftUrl}
            onChange={(e) => {
              setDraftUrl(e.target.value);
              setTestResult(null);
            }}
          />
        }
      />
      <SettingRow
        title={t("Test connection")}
        description={t("Pings the server /version endpoint.")}
        control={
          <div className="flex items-center gap-3">
            {testResult && (
              <span
                className={`inline-flex max-w-field-vw-tight items-center gap-1 text-size-xs ${
                  testResult.ok
                    ? "text-success"
                    : "text-destructive"
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 shrink-0" />
                )}
                {testResult.message}
              </span>
            )}
            <button
              type="button"
              onClick={testConnection}
              disabled={testing || busy}
              className="inline-flex items-center gap-1.5 rounded-control border border-border px-3 py-1.5 text-size-xs font-label text-foreground transition-opacity hover:opacity-80 disabled:opacity-40"
            >
              {testing && <Loader2 className="h-3 w-3 animate-spin" />}
              {t("Test")}
            </button>

          </div>
        }
      />
      <div className="px-1 pb-4">
        <span className="text-size-xs text-muted-foreground">
          {t(
            "Apply pending settings using the bar below.",
          )}
        </span>
      </div>
    </SettingSection>
  );
}
