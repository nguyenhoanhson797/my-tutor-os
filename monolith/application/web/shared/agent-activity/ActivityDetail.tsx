"use client";

/**
 * The detail pane: one event, exactly as received (memo §3).
 *
 * Full arguments, the full result, the input that triggered it, the raw payload
 * and a Copy JSON action. Text is shown as the server sent it — the pane never
 * hides a field itself, so the "Secrets" line appears only because the string
 * says `<redacted>`, not because the UI judged a key sensitive. Below `lg` the
 * pane is a second screen inside the sheet, with a back button the shell owns.
 */

import { useState } from "react";
import { ArrowLeft, Copy } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "@/shared/ui";
import { cn } from "@/shared/ui/styles";
import { formatClockMs, formatDuration, type ActivityRow } from "./model";

export interface ActivityDetailProps {
  row: ActivityRow | null;
  locale: string;
  /** Renders the back button; omitted on the desktop two-pane layout. */
  onBack?: () => void;
  className?: string;
}

export function ActivityDetail({ row, locale, onBack, className }: ActivityDetailProps) {
  const { t } = useTranslation("activity");
  if (!row) {
    return (
      <aside
        aria-label={t("Detail")}
        className={cn("flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground", className)}
      >
        {t("Select an event to see its detail")}
      </aside>
    );
  }

  const meta = [
    formatClockMs(row.at, locale),
    formatDuration(row.durationMs ?? null),
    row.status,
    row.event.actor,
  ].filter(Boolean);

  return (
    <aside aria-label={t("Detail")} className={cn("flex h-full min-h-0 flex-col", className)}>
      <header className="flex items-center gap-2 border-b border-border px-4 py-2">
        {onBack ? (
          <IconButton
            label={t("Back")}
            icon={<ArrowLeft aria-hidden className="h-4 w-4" />}
            size="sm"
            onClick={onBack}
          />
        ) : null}
        <div className="min-w-0">
          <h3 className="truncate text-sm font-strong text-foreground">
            {row.kind} · {row.title}
          </h3>
          <p className="truncate text-size-micro text-muted-foreground">{meta.join(" · ")}</p>
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        <Field label={t("When")} value={formatClockMs(row.at, locale)} />
        {row.durationMs !== undefined && row.durationMs !== null ? (
          <Field label={t("Duration")} value={formatDuration(row.durationMs)} />
        ) : null}
        {row.event.actor ? <Field label={t("Actor")} value={row.event.actor} /> : null}
        {row.detail.triggeredBy ? (
          <Field
            label={t("Triggered by")}
            value={[row.detail.triggeredBy.kind, row.detail.triggeredBy.ref].filter(Boolean).join(" · ")}
          />
        ) : null}
        {row.detail.args ? <Block label={t("Arguments")} value={row.detail.args} /> : null}
        {row.detail.result ? <Block label={t("Result")} value={row.detail.result} /> : null}
        {row.detail.payload ? <Block label={t("Payload")} value={row.detail.payload} /> : null}
        {row.event.truncated ? (
          <p className="text-size-micro text-muted-foreground">{t("Truncated by the server")}</p>
        ) : null}
        <CopyJson row={row} />
      </div>
    </aside>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-size-micro uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="break-words text-size-sm text-foreground">{value}</p>
    </div>
  );
}

function Block({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="mb-1 text-size-micro uppercase tracking-wide text-muted-foreground">{label}</p>
      <pre className="max-h-48 overflow-auto rounded-control border border-border bg-card p-2 font-mono text-size-micro leading-micro whitespace-pre-wrap break-words">
        {value}
      </pre>
    </div>
  );
}

/** Copy JSON: the row's event exactly as the adapter returned it. */
function CopyJson({ row }: { row: ActivityRow }) {
  const { t } = useTranslation("activity");
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    const text = JSON.stringify(row.event, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_500);
    } catch {
      // A clipboard the browser refuses is not a crash: the text is on screen.
      setCopied(false);
    }
  };

  return (
    <div className="flex items-center gap-2 pt-1">
      <Button variant="secondary" size="sm" icon={<Copy aria-hidden className="h-4 w-4" />} onClick={() => void copy()}>
        {copied ? t("Copied") : t("Copy JSON")}
      </Button>
    </div>
  );
}
