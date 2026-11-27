"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Empty, Modal, Skeleton, Tag } from "@/shared/ui/antd";
import { FileText, Image as ImageIcon } from "lucide-react";
import { errorMessage, listAssets, type StudioAsset } from "../api";
import { AssetUploadControl } from "./AssetUploadControl";
import { useAssetDrop } from "@/shared/upload/useAssetDrop";
import { useAssetUpload } from "./useAssetUpload";

export interface AssetLibraryDialogProps {
  open: boolean;
  onCancel: () => void;
  onSelect: (asset: StudioAsset) => void;
  /** Restrict to one MIME prefix, e.g. "image/" or "video/". */
  accept?: string;
  /** Test seam for the scan poll. */
  pollDelayMs?: number;
}

export function AssetLibraryDialog({
  open,
  onCancel,
  onSelect,
  accept,
  pollDelayMs,
}: AssetLibraryDialogProps) {
  const { t } = useTranslation();
  const [assets, setAssets] = useState<StudioAsset[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(
    async (next?: string) => {
      setLoading(true);
      setError("");
      try {
        const page = await listAssets(next);
        setAssets(current => (next ? [...current, ...page.items] : page.items));
        setCursor(page.next_cursor);
      } catch (caught) {
        setError(errorMessage(caught, t("The asset library could not be loaded.")));
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading mirrors the asset request
    if (open) void load();
  }, [open, load]);

  const {
    state: uploadState,
    upload,
    error: uploadError,
  } = useAssetUpload({ onApproved: () => void load(), pollDelayMs });
  const busy = uploadState === "uploading" || uploadState === "scanning";
  const uploadAll = useCallback(
    async (files: File[]) => {
      // One at a time: the hook tracks a single upload and its scan poll.
      for (const file of files) await upload(file);
    },
    [upload],
  );
  // The whole dialog is a drop target: a file may land on the list, not only
  // on the control.
  const { dragging, notice, dropProps } = useAssetDrop({
    multiple: true,
    disabled: busy,
    onFiles: files => void uploadAll(files),
  });

  const visible = accept
    ? assets.filter(asset => asset.mime_type.startsWith(accept))
    : assets;

  return (
    <Modal
      open={open}
      title={t("Your uploads")}
      onCancel={onCancel}
      width="var(--layout-studio-canvas-width)"
      footer={[
        <Button key="close" onClick={onCancel}>
          {t("Close")}
        </Button>,
      ]}
    >
      <div
        {...dropProps}
        className={`space-y-3 rounded-card ${
          dragging ? "ring-2 ring-primary" : ""
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {t("Files you uploaded. Attach them to any course you edit.")}
          </p>
          <AssetUploadControl
            label={t("Upload file")}
            accept={accept}
            multiple
            dragging={dragging}
            notice={notice}
            state={uploadState}
            error={uploadError}
            disabled={busy}
            onPick={files => void uploadAll(files)}
          />
        </div>
        {error ? (
          <Alert
            type="error"
            showIcon
            message={error}
            action={
              <Button size="small" onClick={() => void load()}>
                {t("Retry")}
              </Button>
            }
          />
        ) : null}
        {loading && assets.length === 0 ? (
          <Skeleton active paragraph={{ rows: 4 }} />
        ) : visible.length === 0 ? (
          <Empty description={t("No assets yet. Upload a file to get started.")} />
        ) : (
          <ul className="grid max-h-96 grid-cols-2 gap-3 overflow-auto sm:grid-cols-3">
            {visible.map(asset => {
              const approved = asset.status === "approved";
              return (
                <li key={asset.id}>
                  <button
                    type="button"
                    disabled={!approved}
                    onClick={() => {
                      onSelect(asset);
                      onCancel();
                    }}
                    className="w-full rounded-control border border-border p-2 text-left disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <div className="mb-2 flex h-20 items-center justify-center overflow-hidden rounded-control bg-surface-subtle">
                      {asset.mime_type.startsWith("image/") && approved && asset.url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={asset.url} alt="" className="h-full w-full object-cover" />
                      ) : asset.mime_type.startsWith("image/") ? (
                        <ImageIcon className="size-icon-md" aria-hidden="true" />
                      ) : (
                        <FileText className="size-icon-md" aria-hidden="true" />
                      )}
                    </div>
                    <span className="block truncate text-xs text-muted-foreground">
                      {assetKind(asset.mime_type, key => t(key))}
                    </span>
                    <Tag
                      color={
                        asset.status === "approved"
                          ? "green"
                          : asset.status === "rejected"
                            ? "red"
                            : "gold"
                      }
                      className="mt-1"
                    >
                      {asset.status === "approved"
                        ? t("Approved")
                        : asset.status === "rejected"
                          ? t("Rejected")
                          : t("Scanning")}
                    </Tag>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {cursor ? (
          <Button className="mt-3" onClick={() => void load(cursor)} loading={loading}>
            {t("Load more")}
          </Button>
        ) : null}
      </div>
    </Modal>
  );
}

function assetKind(mime: string, t: (key: string) => string): string {
  if (mime.startsWith("image/")) return t("Image");
  if (mime.startsWith("video/")) return t("Video");
  if (mime.startsWith("audio/")) return t("Audio");
  if (mime === "application/pdf") return t("PDF");
  return t("File");
}
