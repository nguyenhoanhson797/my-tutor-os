"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Switch } from "@/shared/ui/antd";
import { FolderOpen } from "lucide-react";
import type { AuthorBlock } from "@/features/platform/contracts";
import { AssetLibraryDialog } from "../assets/AssetLibraryDialog";
import { UploadAssetButton } from "../assets/UploadAssetButton";
import { TextField } from "./fields";
import { useBlockCommit } from "./textEditors";
import { useSyncedState } from "../useSyncedState";

export function ImageEditor({ block }: { block: Extract<AuthorBlock, { type: "image" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  const [library, setLibrary] = useState(false);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button icon={<FolderOpen className="h-4 w-4" aria-hidden="true" />} onClick={() => setLibrary(true)}>
          {t("Choose image")}
        </Button>
        <UploadAssetButton
          label={t("Upload image")}
          accept="image/"
          onApproved={asset => commit({ ...block.data, asset_id: asset.id })}
        />
        <span className="text-xs text-[var(--muted-foreground)]">
          {block.data.asset_id ? t("Image selected") : t("No image selected")}
        </span>
      </div>
      <TextField
        label={t("Alternative text")}
        value={block.data.alt}
        allowEmpty
        onChange={alt => commit({ ...block.data, alt })}
      />
      <label className="flex items-center gap-2 text-sm">
        <Switch
          checked={block.data.decorative === true}
          onChange={decorative => commit({ ...block.data, decorative })}
        />
        {t("Decorative image (no description needed)")}
      </label>
      <TextField
        label={t("Caption")}
        value={block.data.caption ?? ""}
        allowEmpty
        onChange={caption => commit({ ...block.data, caption })}
      />
      <AssetLibraryDialog
        open={library}
        accept="image/"
        onCancel={() => setLibrary(false)}
        onSelect={asset => commit({ ...block.data, asset_id: asset.id })}
      />
    </div>
  );
}

export function FileEmbedEditor({
  block,
}: {
  block: Extract<AuthorBlock, { type: "file_embed" }>;
}) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  const [library, setLibrary] = useState(false);
  return (
    <div className="space-y-3">
      <TextField
        label={t("File title")}
        value={block.data.title}
        onChange={title => commit({ ...block.data, title })}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button icon={<FolderOpen className="h-4 w-4" aria-hidden="true" />} onClick={() => setLibrary(true)}>
          {t("Choose file")}
        </Button>
        <UploadAssetButton
          label={t("Upload file")}
          onApproved={asset => commit({ ...block.data, asset_id: asset.id })}
        />
        <span className="text-xs text-[var(--muted-foreground)]">
          {block.data.asset_id ? t("File selected") : t("No file selected")}
        </span>
      </div>
      <AssetLibraryDialog
        open={library}
        onCancel={() => setLibrary(false)}
        onSelect={asset => commit({ ...block.data, asset_id: asset.id })}
      />
    </div>
  );
}

const SAFE_VIDEO =
  /^https:\/\/(?:www\.youtube(?:-nocookie)?\.com\/(?:embed\/[A-Za-z0-9_-]+)|player\.vimeo\.com\/video\/\d+)$/;

export function VideoEditor({ block }: { block: Extract<AuthorBlock, { type: "video" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  const [library, setLibrary] = useState(false);
  const [url, setUrl] = useSyncedState(block.data.url ?? "");
  const invalid = url !== "" && !SAFE_VIDEO.test(url);
  return (
    <div className="space-y-3">
      <TextField
        label={t("Video title")}
        value={block.data.title}
        onChange={title => commit({ ...block.data, title })}
      />
      <TextField
        label={t("Embed URL")}
        value={url}
        allowEmpty
        placeholder={t("https://www.youtube-nocookie.com/embed/…")}
        onChange={next => {
          setUrl(next);
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="small"
          disabled={!SAFE_VIDEO.test(url)}
          onClick={() => commit({ ...block.data, url, asset_id: undefined })}
        >
          {t("Use this URL")}
        </Button>
        <Button size="small" icon={<FolderOpen className="h-4 w-4" aria-hidden="true" />} onClick={() => setLibrary(true)}>
          {t("Choose hosted video")}
        </Button>
        <UploadAssetButton
          label={t("Upload video")}
          accept="video/"
          onApproved={asset => commit({ ...block.data, asset_id: asset.id, url: undefined })}
        />
      </div>
      {invalid ? (
        <p className="text-xs text-[var(--destructive)]">
          {t("Use a YouTube or Vimeo embed URL over HTTPS.")}
        </p>
      ) : null}
      <TextField
        label={t("Transcript")}
        value={block.data.transcript ?? ""}
        multiline
        allowEmpty
        onChange={transcript => commit({ ...block.data, transcript })}
      />
      <AssetLibraryDialog
        open={library}
        accept="video/"
        onCancel={() => setLibrary(false)}
        onSelect={asset =>
          commit({ ...block.data, asset_id: asset.id, url: undefined })
        }
      />
    </div>
  );
}
