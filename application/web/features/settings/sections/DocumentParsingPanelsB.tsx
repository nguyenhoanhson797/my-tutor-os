"use client";

import { useTranslation } from "react-i18next";

import {
  SettingRow,
  SettingSection,
} from "@/features/settings/components/shared";
import { Toggle } from "@/features/settings/components/Toggle";
import { fieldClass } from "@/shared/ui";
import { Select } from "@/shared/ui/antd";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";

import {
  JobButton,
  JobLog,
  ModelDownloadRow,
  NotInstalledSection,
  useBackgroundJob,
} from "./DocumentParsingParts";

export function MarkItDownPanel({
  slice,
  available,
  busy,
  onInstalled,
  onSave,
}: {
  slice: Record<string, unknown>;
  available: boolean;
  busy: boolean;
  onInstalled: () => void;
  onSave: (patch: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  const llmImages = Boolean(slice.enable_llm_image_description);

  if (!available) {
    return (
      <NotInstalledSection
        engineId="markitdown"
        title={t("markitdown")}
        onInstalled={onInstalled}
      />
    );
  }

  return (
    <SettingSection
      title={t("markitdown")}
      description={t(
        "Lightweight Markdown conversion with broad format support. No model downloads.",
      )}
    >
      <SettingRow
        title={t("Describe images with the vision model")}
        description={t(
          "Reserved — uses MyTutorOS's vision model to caption images during conversion.",
        )}
        control={
          <Toggle
            checked={llmImages}
            label={t("Describe images with the vision model")}
            disabled={busy}
            onChange={(v) => onSave({ enable_llm_image_description: v })}
          />
        }
      />
    </SettingSection>
  );
}

const PYMUPDF4LLM_IMAGE_FORMATS = ["png", "jpg", "jpeg", "webp"];

export function PyMuPDF4LLMPanel({
  slice,
  available,
  busy,
  onInstalled,
  onSave,
}: {
  slice: Record<string, unknown>;
  available: boolean;
  busy: boolean;
  onInstalled: () => void;
  onSave: (patch: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  const writeImages = slice.write_images !== false;
  const imageFormat =
    typeof slice.image_format === "string" ? slice.image_format : "png";
  const imageDpi = typeof slice.image_dpi === "number" ? slice.image_dpi : 150;

  if (!available) {
    return (
      <NotInstalledSection
        engineId="pymupdf4llm"
        title={t("PyMuPDF4LLM")}
        onInstalled={onInstalled}
      />
    );
  }

  return (
    <SettingSection
      title={t("PyMuPDF4LLM")}
      description={t(
        "Lightweight PDF/e-book → Markdown built on PyMuPDF. No model downloads or CUDA, so it runs on low-end machines.",
      )}
    >
      <SettingRow
        title={t("Extract images")}
        description={t(
          "Save embedded images and rendered vector graphics into the parse, referenced from the Markdown.",
        )}
        control={
          <Toggle
            checked={writeImages}
            label={t("Extract images")}
            disabled={busy}
            onChange={(v) => onSave({ write_images: v })}
          />
        }
      />
      {writeImages && (
        <>
          <SettingRow
            title={t("Image format")}
            control={
              <Select
                className="w-28"
                value={imageFormat}
                disabled={busy}
                options={PYMUPDF4LLM_IMAGE_FORMATS.map((f) => ({
                  value: f,
                  label: f,
                }))}
                onChange={(v) => onSave({ image_format: String(v) })}
              />
            }
          />
          <SettingRow
            title={t("Image resolution (DPI)")}
            description={t("Higher is sharper but larger. 72–600.")}
            control={
              <input
                type="number"
                min={72}
                max={600}
                step={1}
                value={imageDpi}
                disabled={busy}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) onSave({ image_dpi: v });
                }}
                className={fieldClass("md", "w-24")}
              />
            }
          />
        </>
      )}
    </SettingSection>
  );
}

export function LiteParsePanel({
  slice,
  available,
  busy,
  onInstalled,
  onSave,
}: {
  slice: Record<string, unknown>;
  available: boolean;
  busy: boolean;
  onInstalled: () => void;
  onSave: (patch: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  const imageMode =
    typeof slice.image_mode === "string" ? slice.image_mode : "placeholder";
  const extractLinks = slice.extract_links !== false;
  const extractImages = Boolean(slice.extract_images);
  const maxPages = typeof slice.max_pages === "number" ? slice.max_pages : 0;

  if (!available) {
    return (
      <NotInstalledSection
        engineId="liteparse"
        title={t("LiteParse")}
        onInstalled={onInstalled}
      />
    );
  }

  return (
    <SettingSection
      title={t("LiteParse")}
      description={t(
        "Fast Rust-backed PDF/Office/image parser from LlamaIndex. Markdown output, no model downloads.",
      )}
    >
      <SettingRow
        title={t("Image mode")}
        description={t("How images are represented in the output.")}
        control={
          <Select
            className="w-32"
            value={imageMode}
            disabled={busy}
            options={["placeholder", "off", "embed"].map((m) => ({
              value: m,
              label: m,
            }))}
            onChange={(v) => onSave({ image_mode: String(v) })}
          />
        }
      />
      <SettingRow
        title={t("Extract links")}
        description={t("Render [text](url) links in markdown output.")}
        control={
          <Toggle
            checked={extractLinks}
            label={t("Extract links")}
            disabled={busy}
            onChange={(v) => onSave({ extract_links: v })}
          />
        }
      />
      <SettingRow
        title={t("Extract images")}
        description={t("Save embedded images alongside the parsed Markdown.")}
        control={
          <Toggle
            checked={extractImages}
            label={t("Extract images")}
            disabled={busy}
            onChange={(v) => onSave({ extract_images: v })}
          />
        }
      />
      <SettingRow
        title={t("Max pages")}
        description={t("0 = unlimited. Limit pages parsed per document.")}
        control={
          <input
            type="number"
            min={0}
            step={1}
            value={maxPages}
            disabled={busy}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v >= 0) onSave({ max_pages: v });
            }}
            className="w-24 rounded-control border border-border bg-transparent px-2 py-1 text-size-xs text-foreground"
          />
        }
      />
    </SettingSection>
  );
}

type JobKind = "install" | "models";

type JobStatus = {
  state: "running" | "done" | "failed" | "cancelled" | string;
  kind: JobKind;
  lines: string[];
  message: string;
};

// Shared driver for the page's one-click background jobs (pip install / model
// download). Mirrors the MinerU model-download UI: POST to start → poll a shared
// cursor-based log filtered by `kind` → call onDone once on success. Only one
// job runs server-side at a time, so the kind filter keeps each card's view to
// its own job.
