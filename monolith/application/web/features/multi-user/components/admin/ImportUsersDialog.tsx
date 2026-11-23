"use client";

import { useState } from "react";
import { Upload } from "lucide-react";
import { useTranslation } from "react-i18next";

import { importUsers, type UserImportResult } from "@/lib/admin-api";
import { Button, Dialog } from "@/shared/ui";

export function ImportUsersDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: () => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<UserImportResult | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    if (!file) {
      setError(t("Select a CSV file."));
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      setResult(await importUsers(file));
      await onImported();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("Failed to import users"),
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open
      title={t("Import users")}
      size="md"
      busy={submitting}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            {t("Close")}
          </Button>
          <Button
            htmlType="submit"
            form="import-users-form"
            loading={submitting}
            disabled={!file}
          >
            {submitting ? null : <Upload size={14} />}
            {submitting ? t("Importing…") : t("Import")}
          </Button>
        </>
      }
    >
      <form id="import-users-form" onSubmit={submit}>
        <label className="mb-3 block text-xs text-muted-foreground">
          {t("CSV file")}
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setResult(null);
              setError("");
            }}
            disabled={submitting}
            autoFocus
            data-autofocus
            className="mt-1 w-full rounded-control border border-border bg-transparent px-3 py-2 text-sm text-foreground outline-none focus:border-ring"
          />
        </label>

        <p className="mb-3 text-size-micro leading-relaxed text-muted-foreground">
          {t(
            "Header: username,password,preset. Only ordinary user accounts can be imported.",
          )}
        </p>

        {error && <p className="mb-3 text-xs text-destructive">{error}</p>}

        {result && (
          <div className="mb-4">
            <p className="text-sm font-label text-foreground">
              {t("{{created}} created, {{failed}} failed", {
                created: result.created_count,
                failed: result.failed_count,
              })}
            </p>
            <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto text-xs text-muted-foreground">
              {result.results.map((row) => (
                <li
                  key={`${row.row}-${row.username}`}
                  className="flex items-start justify-between gap-3"
                >
                  <span className="min-w-0 truncate">
                    {t("Row {{row}}", { row: row.row })} · {row.username}
                  </span>
                  <span
                    className={
                      row.ok
                        ? "shrink-0 text-success"
                        : "shrink-0 text-destructive"
                    }
                  >
                    {row.ok ? t("Created") : row.error}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </Dialog>
  );
}
