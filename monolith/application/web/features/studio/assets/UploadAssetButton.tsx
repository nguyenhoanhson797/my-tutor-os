"use client";

import { useCallback } from "react";
import type { StudioAsset } from "../api";
import { AssetUploadControl } from "./AssetUploadControl";
import { useAssetDrop } from "@/shared/upload/useAssetDrop";
import { useAssetUpload } from "./useAssetUpload";

export function UploadAssetButton({
  label,
  accept,
  onApproved,
  pollDelayMs,
  multiple = false,
}: {
  label: string;
  accept?: string;
  onApproved: (asset: StudioAsset) => void;
  pollDelayMs?: number;
  /** Set only where the caller can take more than one approved asset. */
  multiple?: boolean;
}) {
  const { state, upload, error } = useAssetUpload({ onApproved, pollDelayMs });
  const busy = state === "uploading" || state === "scanning";

  const uploadAll = useCallback(
    async (files: File[]) => {
      // One at a time: the hook tracks a single upload and its scan poll.
      for (const file of files) await upload(file);
    },
    [upload],
  );
  const { dragging, notice, dropProps } = useAssetDrop({
    multiple,
    disabled: busy,
    onFiles: files => void uploadAll(files),
  });

  return (
    <div
      {...dropProps}
      className={`rounded-control ${dragging ? "ring-2 ring-primary" : ""}`}
    >
      <AssetUploadControl
        label={label}
        accept={accept}
        multiple={multiple}
        dragging={dragging}
        notice={notice}
        state={state}
        error={error}
        disabled={busy}
        onPick={files => void uploadAll(files)}
      />
    </div>
  );
}
