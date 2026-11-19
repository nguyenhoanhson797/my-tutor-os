"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useSettings } from "@/features/settings/store/SettingsStore";
import { useStagedSettings } from "@/features/settings/store/useStagedSettings";
import { SettingsPageHeader } from "@/features/settings/components/shared";
import { MinerUEngineSettings } from "@/features/settings/components/MinerUEngineSettings";
import { apiFetch, apiUrl } from "@/lib/api";

import {
  ENGINE_DESCRIPTION_KEYS,
  ENGINE_NAME_KEYS,
  type DocumentParsingPayload,
} from "./documentParsingTypes";
import { DoclingPanel, TikaPanel } from "./DocumentParsingPanelsA";
import {
  LiteParsePanel,
  MarkItDownPanel,
  PyMuPDF4LLMPanel,
} from "./DocumentParsingPanelsB";
import { TextOnlyPanel } from "./DocumentParsingParts";
import { ImageDescriptionModelSetting } from "./ImageDescriptionModelSetting";

async function fetchDocumentParsing(
  loadError: string,
): Promise<DocumentParsingPayload> {
  const response = await apiFetch(apiUrl("/api/settings/document-parsing"));
  const payload = (await response.json().catch(() => ({}))) as
    | DocumentParsingPayload
    | { detail?: string };
  if (!response.ok) {
    throw new Error(
      "detail" in payload && payload.detail ? payload.detail : loadError,
    );
  }
  return payload as DocumentParsingPayload;
}

export default function DocumentParsingSettingsPage() {
  const { t } = useTranslation();
  const [liveData, setLiveData] = useState<DocumentParsingPayload | null>(null);
  const [data, setData] = useStagedSettings("document-parsing", liveData, setLiveData);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { applying: busy, draftRevision } = useSettings();

  const load = useCallback(async () => {
    try {
      const payload = await fetchDocumentParsing(
        t("Failed to load document parsing settings."),
      );
      setLiveData(payload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    fetchDocumentParsing(t("Failed to load document parsing settings."))
      .then((payload) => {
        setLiveData(payload);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
  }, [t, draftRevision]);

  const putDocumentParsing = async (body: Record<string, unknown>) => {
    setData((current) => {
      if (!current) return current;
      const engines = { ...current.engines };
      for (const [name, patch] of Object.entries((body.engines ?? {}) as Record<string, Record<string, unknown>>)) {
        engines[name] = { ...engines[name], ...patch };
      }
      return { ...current, ...body, engines } as DocumentParsingPayload;
    });
    return true;
  };

  return (
    <div>
      <SettingsPageHeader
        title={t("Document Parsing")}
        description={t(
          "How uploaded documents are converted into text for knowledge bases and question generation. Pick an engine and its options. Local model downloads are off by default — they only happen when you explicitly allow them.",
        )}
      />

      {loading && (
        <div className="flex items-center gap-2 text-size-compact text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("Loading...")}
        </div>
      )}

      {!loading && error && (
        <div className="mb-5 rounded-card border border-destructive/30 bg-destructive-surface px-4 py-3 text-size-compact text-destructive-soft-foreground">
          {error}
        </div>
      )}

      {!loading && data && (
        <>
          <ImageDescriptionModelSetting
            value={data.image_description_model ?? null}
            disabled={busy}
            onChange={(selection) => putDocumentParsing({ image_description_model: selection })}
          />
          <section className="mb-10">
            <header className="mb-3">
              <h2 className="text-size-base font-strong tracking-tight text-foreground">
                {t("Engine")}
              </h2>
              <p className="mt-1 text-size-xs leading-relaxed text-muted-foreground">
                {t(
                  "The active engine handles all parsing. Text-only is built in and extracts plain text; markitdown is lightweight and optional; MinerU and Docling produce richer structure, while Tika provides broad remote text extraction.",
                )}
              </p>
            </header>
            <div className="flex flex-col gap-2">
              {data.available_engines.map((engine) => {
                const active = engine.id === data.engine;
                const nameKey = ENGINE_NAME_KEYS[engine.id];
                const descriptionKey = ENGINE_DESCRIPTION_KEYS[engine.id];
                return (
                  <button
                    key={engine.id}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      !active && putDocumentParsing({ engine: engine.id })
                    }
                    className={`flex items-start justify-between gap-4 rounded-card border px-4 py-3 text-left transition-colors disabled:opacity-60 ${
                      active
                        ? "border-foreground bg-card"
                        : "border-border hover:border-foreground/40"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-size-compact font-label text-foreground">
                          {nameKey ? t(nameKey) : engine.name}
                        </span>
                        {active && (
                          <span className="rounded-full bg-ink px-2 py-0.5 text-size-micro font-label text-ink-foreground">
                            {t("Active")}
                          </span>
                        )}
                        {!engine.available && (
                          <span className="rounded-full border border-border px-2 py-0.5 text-size-micro text-muted-foreground">
                            {t("Not installed")}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-size-xs text-muted-foreground">
                        {descriptionKey
                          ? t(descriptionKey)
                          : engine.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {data.engine === "text_only" && <TextOnlyPanel />}

          {data.engine === "mineru" && <MinerUEngineSettings />}

          {data.engine === "docling" && (
            <DoclingPanel
              slice={data.engines.docling || {}}
              readiness={data.readiness.docling}
              available={
                data.available_engines.find((e) => e.id === "docling")
                  ?.available ?? false
              }
              busy={busy}
              onInstalled={load}
              tokenSet={data.docling?.api_token_set ?? false}
              onSave={(patch) =>
                putDocumentParsing({ engines: { docling: patch } })
              }
            />
          )}

          {data.engine === "markitdown" && (
            <MarkItDownPanel
              slice={data.engines.markitdown || {}}
              available={
                data.available_engines.find((e) => e.id === "markitdown")
                  ?.available ?? false
              }
              busy={busy}
              onInstalled={load}
              onSave={(patch) =>
                putDocumentParsing({ engines: { markitdown: patch } })
              }
            />
          )}

          {data.engine === "pymupdf4llm" && (
            <PyMuPDF4LLMPanel
              slice={data.engines.pymupdf4llm || {}}
              available={
                data.available_engines.find((e) => e.id === "pymupdf4llm")
                  ?.available ?? false
              }
              busy={busy}
              onInstalled={load}
              onSave={(patch) =>
                putDocumentParsing({ engines: { pymupdf4llm: patch } })
              }
            />
          )}

          {data.engine === "liteparse" && (
            <LiteParsePanel
              slice={data.engines.liteparse || {}}
              available={
                data.available_engines.find((e) => e.id === "liteparse")
                  ?.available ?? false
              }
              busy={busy}
              onInstalled={load}
              onSave={(patch) =>
                putDocumentParsing({ engines: { liteparse: patch } })
              }
            />
          )}

          {data.engine === "tika" && (
            <TikaPanel
              slice={data.engines.tika || {}}
              readiness={data.readiness.tika}
              busy={busy}
              onSave={(patch) =>
                putDocumentParsing({ engines: { tika: patch } })
              }
            />
          )}
        </>
      )}
    </div>
  );
}
