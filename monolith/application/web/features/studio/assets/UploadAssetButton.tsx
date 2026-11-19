"use client";

import { useTranslation } from "react-i18next";
import { Tag } from "@/shared/ui/antd";
import { UploadCloud } from "lucide-react";
import type { StudioAsset } from "../api";
import { useAssetUpload } from "./useAssetUpload";

export function UploadAssetButton({
  label,
  accept,
  onApproved,
  pollDelayMs,
}: {
  label: string;
  accept?: string;
  onApproved: (asset: StudioAsset) => void;
  pollDelayMs?: number;
}) {
  const { t } = useTranslation();
  const { state, upload, error } = useAssetUpload({ onApproved, pollDelayMs });
  const inputAccept = accept ? (accept.endsWith("/") ? `${accept}*` : accept) : undefined;

  return (
    <div className="space-y-1">
      <label className="inline-flex cursor-pointer items-center gap-2 rounded-control border border-border px-3 py-2 text-sm hover:border-primary">
        <UploadCloud className="h-4 w-4" aria-hidden="true" />
        {label}
        <input
          type="file"
          accept={inputAccept}
          className="sr-only"
          aria-label={label}
          onChange={event => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
            event.target.value = "";
          }}
        />
      </label>
      {state === "uploading" || state === "scanning" ? <Tag color="gold">{t("Scanning")}</Tag> : null}
      {state === "rejected" ? <Tag color="red">{t("Rejected")}</Tag> : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
