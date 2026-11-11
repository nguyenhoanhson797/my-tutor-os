"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  SettingRow,
  SettingSection,
  SettingsPageHeader,
} from "@/features/settings/components/shared";
import { useSettings } from "@/features/settings/store/SettingsStore";
import { apiFetch, apiUrl } from "@/lib/api";
import { EXTENSION_ENDPOINTS } from "@/lib/settings-extensions";
import { InputNumber } from "@/shared/ui/antd";

/** Thousands separators for the size and character limits (display only). */
const withSeparators = (value: number | string | undefined) =>
  `${value ?? ""}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const withoutSeparators = (value: string | undefined) =>
  (value ?? "").replace(/,/g, "");

type AttachmentSettings = {
  max_file_mb: number;
  max_total_mb: number;
  max_chars_per_doc: number;
  max_chars_total: number;
};

type AttachmentSettingsPayload = {
  settings: AttachmentSettings;
  effective: {
    max_file_bytes: number;
    max_total_bytes: number;
    max_chars_per_doc: number;
    max_chars_total: number;
    ws_max_size: number;
  };
  bounds: {
    max_file_mb: [number, number];
    max_total_mb: [number, number];
    chars: [number, number];
  };
  restart_required_for_larger_uploads: boolean;
};

function normalizeDraft(
  payload: AttachmentSettingsPayload,
): AttachmentSettings {
  return { ...payload.settings };
}

export default function AttachmentSettingsPage() {
  const { t } = useTranslation();
  const { registerExtension, pendingExtensionPayload, draftRevision } =
    useSettings();
  const [payload, setPayload] = useState<AttachmentSettingsPayload | null>(
    null,
  );
  const [draft, setDraft] = useState<AttachmentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const response = await apiFetch(
          apiUrl(EXTENSION_ENDPOINTS["chat-attachments"]),
        );
        const data = (await response.json().catch(() => ({}))) as
          | AttachmentSettingsPayload
          | { detail?: string };
        if (!response.ok) {
          throw new Error(
            "detail" in data && data.detail
              ? data.detail
              : t("Failed to load attachment settings."),
          );
        }
        if (cancelled) return;
        const next = data as AttachmentSettingsPayload;
        setPayload(next);
        const pending = pendingExtensionPayload("chat-attachments") as
          | AttachmentSettings
          | undefined;
        setDraft(pending ?? normalizeDraft(next));
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [draftRevision, pendingExtensionPayload, t]);

  const dirty = useMemo(() => {
    if (!payload || !draft) return false;
    const current = normalizeDraft(payload);
    return (
      current.max_file_mb !== draft.max_file_mb ||
      current.max_total_mb !== draft.max_total_mb ||
      current.max_chars_per_doc !== draft.max_chars_per_doc ||
      current.max_chars_total !== draft.max_chars_total
    );
  }, [draft, payload]);

  // Flush through the global Apply (top toolbar) instead of a local button.
  const draftRef = useRef(draft);
  useLayoutEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const save = useCallback(async () => {
    const current = draftRef.current;
    if (!current) return;
    setError(null);
    try {
      const response = await apiFetch(
        apiUrl(EXTENSION_ENDPOINTS["chat-attachments"]),
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(current),
        },
      );
      const data = (await response.json().catch(() => ({}))) as
        | AttachmentSettingsPayload
        | { detail?: string };
      if (!response.ok) {
        throw new Error(
          "detail" in data && data.detail
            ? String(data.detail)
            : t("Failed to save attachment settings."),
        );
      }
      const next = data as AttachmentSettingsPayload;
      setPayload(next);
      setDraft(normalizeDraft(next));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  }, [t]);

  useEffect(() => {
    registerExtension("chat-attachments", { dirty, save, payload: draft });
    return () => registerExtension("chat-attachments", null);
  }, [dirty, draft, save, registerExtension]);

  const setField = (field: keyof AttachmentSettings) => (value: number) =>
    setDraft((current) => (current ? { ...current, [field]: value } : current));

  const bounds = payload?.bounds;

  return (
    <div>
      <SettingsPageHeader
        title={t("Attachments")}
        description={t(
          "Upload caps and extraction budgets for files attached in chat — shared by the main chat, books, quiz follow-ups, and partners.",
        )}
      />

      {loading && (
        <div className="flex items-center gap-2 text-size-compact text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("Loading attachment settings...")}
        </div>
      )}

      {!loading && error && (
        <div className="mb-5 rounded-card border border-destructive/30 bg-destructive-surface px-4 py-3 text-size-compact text-destructive-soft-foreground">
          {error}
        </div>
      )}

      {!loading && payload && draft && (
        <>
          <SettingSection
            title={t("Size limits")}
            description={t(
              "After applying changes, lower limits take effect immediately. Raising limits needs a backend restart so larger uploads fit through the WebSocket transport.",
            )}
          >
            <SettingRow
              title={t("Max file size (MB)")}
              description={t("Largest single file the composer accepts.")}
              control={
                <InputNumber
                  aria-label={t("Max file size (MB)")}
                  className="w-28"
                  min={bounds?.max_file_mb[0] ?? 1}
                  max={bounds?.max_file_mb[1] ?? 1024}
                  formatter={withSeparators}
                  parser={withoutSeparators}
                  value={draft.max_file_mb}
                  onChange={(value) =>
                    setField("max_file_mb")(Number(value ?? 0))
                  }
                />
              }
            />
            <SettingRow
              title={t("Max total per message (MB)")}
              description={t(
                "Combined size of all attachments on a single message. Never below the per-file cap.",
              )}
              control={
                <InputNumber
                  aria-label={t("Max total per message (MB)")}
                  className="w-28"
                  min={bounds?.max_total_mb[0] ?? 1}
                  max={bounds?.max_total_mb[1] ?? 2048}
                  formatter={withSeparators}
                  parser={withoutSeparators}
                  value={draft.max_total_mb}
                  onChange={(value) =>
                    setField("max_total_mb")(Number(value ?? 0))
                  }
                />
              }
            />
          </SettingSection>

          <SettingSection
            title={t("Extraction budgets")}
            description={t(
              "Documents are converted to text and inlined into the model context. These budgets bound how much text a single file and a whole message may contribute — raise them for large documents, at the cost of context window and tokens.",
            )}
          >
            <SettingRow
              title={t("Max characters per document")}
              description={t(
                "Text extracted beyond this from one file is truncated with a notice.",
              )}
              control={
                <InputNumber
                  aria-label={t("Max characters per document")}
                  className="w-36"
                  min={bounds?.chars[0] ?? 10000}
                  max={bounds?.chars[1] ?? 5000000}
                  step={10000}
                  formatter={withSeparators}
                  parser={withoutSeparators}
                  value={draft.max_chars_per_doc}
                  onChange={(value) =>
                    setField("max_chars_per_doc")(Number(value ?? 0))
                  }
                />
              }
            />
            <SettingRow
              title={t("Max characters per message")}
              description={t(
                "Total extracted text across all documents on one message.",
              )}
              control={
                <InputNumber
                  aria-label={t("Max characters per message")}
                  className="w-36"
                  min={bounds?.chars[0] ?? 10000}
                  max={bounds?.chars[1] ?? 5000000}
                  step={10000}
                  formatter={withSeparators}
                  parser={withoutSeparators}
                  value={draft.max_chars_total}
                  onChange={(value) =>
                    setField("max_chars_total")(Number(value ?? 0))
                  }
                />
              }
            />
          </SettingSection>

          <p className="mt-2 text-size-micro leading-relaxed text-muted-foreground">
            {t(
              "Note: images are sent to the model provider as-is — provider-side size limits still apply regardless of these caps.",
            )}
          </p>
        </>
      )}
    </div>
  );
}
