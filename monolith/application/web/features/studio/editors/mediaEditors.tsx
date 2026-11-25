"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Switch } from "@/shared/ui/antd";
import { FolderOpen } from "lucide-react";
import type { AuthorBlock } from "@/shared/contracts/platform";
import { AssetLibraryDialog } from "../assets/AssetLibraryDialog";
import { UploadAssetButton } from "../assets/UploadAssetButton";
import { useBlockCommit } from "./textEditors";
import { useSyncedState } from "../useSyncedState";
import { InlineField, InlineLabeled, InlineSurface } from "./inline";
import styles from "./inline.module.css";

export function ImageEditor({ block }: { block: Extract<AuthorBlock, { type: "image" }> }) {
  const { t } = useTranslation();
  const commit = useBlockCommit(block);
  const [library, setLibrary] = useState(false);
  return (
    <InlineSurface>
      <div
        className={`${styles.toolbar} rounded-control border border-dashed border-border p-2`}
      >
        <Button icon={<FolderOpen className="h-4 w-4" aria-hidden="true" />} onClick={() => setLibrary(true)}>
          {t("Choose image")}
        </Button>
        <UploadAssetButton
          label={t("Upload image")}
          accept="image/"
          onApproved={asset => commit({ ...block.data, asset_id: asset.id })}
        />
        <span className={styles.meta}>
          {block.data.asset_id ? t("Image selected") : t("No image selected")}
        </span>
      </div>
      <InlineLabeled label={t("Caption")}>
        <InlineField
          label={t("Caption")}
          value={block.data.caption ?? ""}
          allowEmpty
          placeholder={t("Caption")}
          onChange={caption => commit({ ...block.data, caption })}
        />
      </InlineLabeled>
      <InlineLabeled label={t("Alternative text")}>
        <InlineField
          label={t("Alternative text")}
          value={block.data.alt}
          allowEmpty
          placeholder={t("Describe the image")}
          onChange={alt => commit({ ...block.data, alt })}
        />
      </InlineLabeled>
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <Switch
          checked={block.data.decorative === true}
          onChange={decorative => commit({ ...block.data, decorative })}
        />
        {t("Decorative image (no description needed)")}
      </label>
      <AssetLibraryDialog
        open={library}
        accept="image/"
        onCancel={() => setLibrary(false)}
        onSelect={asset => commit({ ...block.data, asset_id: asset.id })}
      />
    </InlineSurface>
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
    <InlineSurface>
      <InlineField
        label={t("File title")}
        value={block.data.title}
        onChange={title => commit({ ...block.data, title })}
        scale="font-semibold"
      />
      <div className={styles.toolbar}>
        <Button icon={<FolderOpen className="h-4 w-4" aria-hidden="true" />} onClick={() => setLibrary(true)}>
          {t("Choose file")}
        </Button>
        <UploadAssetButton
          label={t("Upload file")}
          onApproved={asset => commit({ ...block.data, asset_id: asset.id })}
        />
        <span className={styles.meta}>
          {block.data.asset_id ? t("File selected") : t("No file selected")}
        </span>
      </div>
      <AssetLibraryDialog
        open={library}
        onCancel={() => setLibrary(false)}
        onSelect={asset => commit({ ...block.data, asset_id: asset.id })}
      />
    </InlineSurface>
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
    <InlineSurface>
      <InlineField
        label={t("Video title")}
        value={block.data.title}
        onChange={title => commit({ ...block.data, title })}
        scale="font-semibold"
      />
      <InlineLabeled label={t("Embed URL")}>
        <div className={styles.codeBox}>
          <InlineField
            label={t("Embed URL")}
          value={url}
          allowEmpty
            placeholder={t("https://www.youtube-nocookie.com/embed/.")}
            onChange={setUrl}
            ariaDescribedBy="video-url-hint"
          />
          <span id="video-url-hint" className={styles.meta}>
            {t("Use a YouTube or Vimeo embed URL over HTTPS.")}
          </span>
        </div>
      </InlineLabeled>
      <div className={styles.toolbar}>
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
        <p className={`${styles.meta} text-destructive`} role="alert">
          {t("Use a YouTube or Vimeo embed URL over HTTPS.")}
        </p>
      ) : null}
      <InlineLabeled label={t("Transcript")}>
        <InlineField
          label={t("Transcript")}
          value={block.data.transcript ?? ""}
          multiline
          rows={3}
          allowEmpty
          placeholder={t("Transcript")}
          onChange={transcript => commit({ ...block.data, transcript })}
          className={styles.meta}
        />
      </InlineLabeled>
      <AssetLibraryDialog
        open={library}
        accept="video/"
        onCancel={() => setLibrary(false)}
        onSelect={asset => commit({ ...block.data, asset_id: asset.id, url: undefined })}
      />
    </InlineSurface>
  );
}


