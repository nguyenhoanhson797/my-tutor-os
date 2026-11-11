"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, Loader2, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { apiFetch, apiUrl } from "@/lib/api";
import {
  SettingRow,
  SettingSection,
  inputClass,
} from "@/features/settings/components/shared";
import { Toggle } from "@/features/settings/components/Toggle";
import { fieldClass } from "@/shared/ui";

import type { Readiness } from "./documentParsingTypes";

type JobKind = "install" | "models";

type JobStatus = {
  state: "running" | "done" | "failed" | "cancelled" | string;
  kind: JobKind;
  lines: string[];
  message: string;
};

const PIP_HINT: Record<string, string> = {
  docling: "pip install mytutoros[parse-docling]",
  markitdown: "pip install mytutoros[parse-markitdown]",
  pymupdf4llm: "pip install mytutoros[parse-pymupdf4llm]",
  liteparse: "pip install mytutoros[parse-liteparse]",
};

export function TextOnlyPanel() {
  const { t } = useTranslation();
  return (
    <SettingSection
      title={t("Text-only")}
      description={t(
        "Built-in plain text extraction for PDF, Office, and text files. No optional parser package, model download, OCR, or layout reconstruction.",
      )}
    >
      <SettingRow
        title={t("Model status")}
        control={
          <ReadinessBadge
            readiness={{ ready: true, reason: "ready", message: "" }}
          />
        }
      />
    </SettingSection>
  );
}

function ReadinessBadge({ readiness }: { readiness?: Readiness }) {
  const { t } = useTranslation();
  if (!readiness) return null;
  return (
    <span
      className={`inline-flex items-center gap-1 text-size-xs ${
        readiness.ready
          ? "text-success"
          : "text-warning"
      }`}
    >
      {readiness.ready ? (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <XCircle className="h-3.5 w-3.5 shrink-0" />
      )}
      {readiness.ready ? t("Ready to parse.") : t(readiness.message)}
    </span>
  );
}

// Full-width readiness line for engines whose "not ready" guidance is a
// multi-sentence message (e.g. Docling's "models not downloaded" hint). A long
// message must wrap full-width — it doesn't fit a SettingRow's compact,
// non-shrinking control slot (which overflows and squeezes the title).
export function ReadinessNotice({ readiness }: { readiness?: Readiness }) {
  const { t } = useTranslation();
  if (!readiness) return null;
  if (readiness.ready) {
    return (
      <div className="flex items-center gap-1.5 py-3.5 text-size-xs text-success">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        {t("Ready to parse.")}
      </div>
    );
  }
  return (
    <div className="py-3.5">
      <div className="flex items-start gap-2 rounded-control border border-warning/30 bg-warning-surface px-3 py-2.5 text-size-xs leading-relaxed text-warning-foreground">
        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0">{t(readiness.message)}</span>
      </div>
    </div>
  );
}

export function useBackgroundJob(
  kind: JobKind,
  startUrl: string,
  engineId: string,
  onDone: () => void,
) {
  const { t } = useTranslation();
  const [job, setJob] = useState<JobStatus | null>(null);
  const [starting, setStarting] = useState(false);
  const cursor = useRef(0);
  const notifiedDone = useRef(false);

  useEffect(() => {
    if (job?.state !== "running") return;
    const timer = setInterval(async () => {
      try {
        const response = await apiFetch(
          apiUrl(
            `/api/settings/document-parsing/job/status?cursor=${cursor.current}`,
          ),
        );
        if (!response.ok) return;
        const data = (await response.json()) as {
          state?: string;
          kind?: string;
          lines?: string[];
          next_cursor?: number;
          message?: string;
        };
        // A different kind of job is running — leave our view alone.
        if (data.kind && data.kind !== kind) return;
        cursor.current = data.next_cursor ?? cursor.current;
        setJob((current) =>
          current
            ? {
                state: data.state || current.state,
                kind,
                lines: [...current.lines, ...(data.lines || [])].slice(-100),
                message: data.message || "",
              }
            : current,
        );
        if (data.state === "done" && !notifiedDone.current) {
          notifiedDone.current = true;
          onDone();
        }
      } catch {
        // transient network error — keep polling
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [job?.state, kind, onDone]);

  async function start() {
    setStarting(true);
    notifiedDone.current = false;
    try {
      const response = await apiFetch(apiUrl(startUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ engine: engineId }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        detail?: string;
      };
      if (!response.ok || !data.ok) {
        setJob({
          state: "failed",
          kind,
          lines: [],
          message: data.message || data.detail || t("Failed."),
        });
        return;
      }
      cursor.current = 0;
      setJob({ state: "running", kind, lines: [], message: "" });
    } finally {
      setStarting(false);
    }
  }

  async function cancel() {
    try {
      await apiFetch(apiUrl("/api/settings/document-parsing/job/cancel"), {
        method: "POST",
      });
    } catch {
      // status polling surfaces the final state either way
    }
  }

  return { job, starting, start, cancel };
}

// Status line + streamed log for a background job, shared by install / download.
export function JobLog({
  job,
  runningLabel,
  doneLabel,
}: {
  job: JobStatus | null;
  runningLabel: string;
  doneLabel: string;
}) {
  if (!job) return null;
  return (
    <div className="px-1 pb-1">
      <div
        className={`mb-2 inline-flex items-center gap-1.5 text-size-xs ${
          job.state === "done"
            ? "text-success"
            : job.state === "running"
              ? "text-muted-foreground"
              : "text-destructive"
        }`}
      >
        {job.state === "running" ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : job.state === "done" ? (
          <CheckCircle2 className="h-3.5 w-3.5" />
        ) : (
          <XCircle className="h-3.5 w-3.5" />
        )}
        {job.state === "running"
          ? runningLabel
          : job.state === "done"
            ? doneLabel
            : job.message || job.state}
      </div>
      {job.lines.length > 0 && (
        <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-control border border-border/60 bg-card px-3 py-2 font-mono text-size-micro leading-relaxed text-muted-foreground">
          {job.lines.join("\n")}
        </pre>
      )}
    </div>
  );
}

export function JobButton({
  running,
  starting,
  label,
  onStart,
  onCancel,
}: {
  running: boolean;
  starting: boolean;
  label: string;
  onStart: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  if (running) {
    return (
      <button
        type="button"
        onClick={onCancel}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-control border border-border px-3 py-1.5 text-size-xs font-label text-foreground transition-opacity hover:opacity-80"
      >
        {t("Cancel")}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onStart}
      disabled={starting}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-control bg-ink px-3 py-1.5 text-size-xs font-label text-ink-foreground transition-opacity hover:opacity-80 disabled:opacity-40"
    >
      {starting ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        <Download className="h-3 w-3" />
      )}
      {label}
    </button>
  );
}

// The active engine's panel when its optional package isn't installed: a clean
// section with the pip hint and a one-click installer. Keeps install in ONE
// place per engine; reloads on success so the engine flips to available.
export function NotInstalledSection({
  engineId,
  title,
  onInstalled,
}: {
  engineId: string;
  title: string;
  onInstalled: () => void;
}) {
  const { t } = useTranslation();
  const { job, starting, start, cancel } = useBackgroundJob(
    "install",
    "/api/settings/document-parsing/install",
    engineId,
    onInstalled,
  );

  return (
    <SettingSection
      title={title}
      description={t(
        "Not installed yet. Install the package to use this engine — runs on the server, no terminal needed.",
      )}
    >
      <SettingRow
        title={t("Install package")}
        description={PIP_HINT[engineId]}
        control={
          <JobButton
            running={job?.state === "running"}
            starting={starting}
            label={t("Download & install")}
            onStart={start}
            onCancel={cancel}
          />
        }
      />
      <JobLog
        job={job}
        runningLabel={t("Installing {{name}}…", { name: title })}
        doneLabel={t("Installed. Reloading…")}
      />
    </SettingSection>
  );
}

// One-click model-weight download for an installed engine that still needs its
// models (e.g. Docling). Mirrors MinerU's "Download models"; reloads readiness
// on success so the gate clears.
export function ModelDownloadRow({
  engineId,
  title,
  onDownloaded,
}: {
  engineId: string;
  title: string;
  onDownloaded: () => void;
}) {
  const { t } = useTranslation();
  const { job, starting, start, cancel } = useBackgroundJob(
    "models",
    "/api/settings/document-parsing/models/download",
    engineId,
    onDownloaded,
  );

  return (
    <>
      <SettingRow
        title={t("Download models")}
        description={t(
          "Fetch the model weights onto the server now — no terminal needed.",
        )}
        control={
          <JobButton
            running={job?.state === "running"}
            starting={starting}
            label={t("Download models")}
            onStart={start}
            onCancel={cancel}
          />
        }
      />
      <JobLog
        job={job}
        runningLabel={t("Downloading {{name}} models…", { name: title })}
        doneLabel={t("Downloaded. Reloading…")}
      />
    </>
  );
}
