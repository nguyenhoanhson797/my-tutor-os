"use client";

import { useTranslation } from "react-i18next";
import { Tag } from "@/shared/ui/antd";
import { UploadCloud } from "lucide-react";
import type { AssetUploadState } from "./useAssetUpload";

/**
 * The visible upload control: a labelled file input plus the scan state. It
 * owns no upload logic, so a surface can put the same control inside its own
 * drop target (the asset library does).
 */
export function AssetUploadControl({
  label,
  accept,
  multiple = false,
  dragging = false,
  notice = "",
  state,
  error = "",
  onPick,
  disabled = false,
}: {
  label: string;
  accept?: string;
  multiple?: boolean;
  dragging?: boolean;
  notice?: string;
  state: AssetUploadState;
  error?: string;
  onPick: (files: File[]) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const busy = state === "uploading" || state === "scanning";
  const inputAccept = accept ? (accept.endsWith("/") ? `${accept}*` : accept) : undefined;

  return (
    <div className="space-y-1">
      <label className="inline-flex cursor-pointer items-center gap-2 rounded-control border border-border px-3 py-2 text-sm hover:border-primary">
        <UploadCloud className="h-4 w-4" aria-hidden="true" />
        {label}
        <input
          type="file"
          accept={inputAccept}
          multiple={multiple}
          className="sr-only"
          aria-label={label}
          disabled={disabled}
          onChange={event => {
            const files = Array.from(event.target.files ?? []);
            if (files.length) onPick(files);
            event.target.value = "";
          }}
        />
      </label>
      {dragging ? <p className="text-xs text-muted-foreground">{t("Drop to upload")}</p> : null}
      {notice ? <p className="text-xs text-destructive">{notice}</p> : null}
      {busy ? <Tag color="gold">{t("Scanning")}</Tag> : null}
      {state === "rejected" ? <Tag color="red">{t("Rejected")}</Tag> : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
