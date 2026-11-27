"use client";

import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Skeleton, Select, Tag } from "@/shared/ui/antd";
import { UploadCloud } from "lucide-react";
import { LANGUAGE_NATIVE_NAMES, PRODUCT_LANGUAGES, isAppLanguage } from "@/i18n/languages";
import { useAssetDrop } from "@/shared/upload/useAssetDrop";
import { useAssetUpload } from "../assets/useAssetUpload";
import { useStudio } from "../StudioContext";
import { useCourseMetadata } from "../useCourseMetadata";
import { TextField } from "../editors/fields";
import { ObjectivesEditor } from "../properties/ObjectivesEditor";

export function CoverUpload({
  onApproved,
  pollDelayMs = 1500,
}: {
  onApproved: (assetId: string) => void;
  pollDelayMs?: number;
}) {
  const { t } = useTranslation();
  const { state, asset, error, upload } = useAssetUpload({
    onApproved: found => onApproved(found.id),
    pollDelayMs,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = state === "uploading" || state === "scanning";
  const { dragging, notice, dropProps } = useAssetDrop({
    disabled: busy,
    onFiles: files => void upload(files[0]),
  });

  return (
    <div
      {...dropProps}
      className={`space-y-2 rounded-control ${
        dragging ? "ring-2 ring-primary" : ""
      }`}
    >
      <span className="block text-sm font-label text-foreground">{t("Cover image")}</span>
      <Button
        icon={<UploadCloud className="h-4 w-4" aria-hidden="true" />}
        onClick={() => inputRef.current?.click()}
      >
        {t("Upload cover")}
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg"
        hidden
        aria-label={t("Upload cover")}
        onChange={event => {
          const file = event.target.files?.[0];
          if (file) void upload(file);
          event.target.value = "";
        }}
      />
      {dragging ? <p className="text-xs text-muted-foreground">{t("Drop to upload")}</p> : null}
      {notice ? <p className="text-xs text-destructive">{notice}</p> : null}
      {busy ? <Tag color="gold">{t("Scanning")}</Tag> : null}
      {state === "approved" && asset?.url ? (
        <div>
          <Tag color="green">{t("Approved")}</Tag>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={asset.url}
            alt={t("Course cover preview")}
            className="mt-2 max-h-40 rounded-card object-cover"
          />
        </div>
      ) : null}
      {state === "rejected" ? <Tag color="red">{t("Rejected")}</Tag> : null}
      {error ? <Alert type="error" showIcon message={error} /> : null}
    </div>
  );
}

export function CourseTab() {
  const { t } = useTranslation();
  const { draft } = useStudio();
  const { save, saving, error } = useCourseMetadata();
  const content = draft.content;

  if (!content) return <Skeleton active paragraph={{ rows: 6 }} />;

  const language = content.language ?? "en";
  // A stored value outside the product locales stays selectable instead of being silently replaced.
  const languageOptions = [
    ...PRODUCT_LANGUAGES.map(code => ({ value: code, label: LANGUAGE_NATIVE_NAMES[code] })),
    ...(isAppLanguage(language) ? [] : [{ value: language, label: language }]),
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-5 rounded-card border border-border bg-card p-panel">
      {/*
        The studio bar already names the surface. The card keeps one muted line
        of context instead of its own title row.
      */}
      <header>
        <h2 className="sr-only">{t("Course details")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("These details appear on your course page and in the marketplace listing.")}
        </p>
      </header>
      {error ? <Alert type="error" showIcon message={error} /> : null}
      <TextField
        label={t("Course title")}
        value={content.title}
        onChange={title => void save({ title })}
      />
      <TextField
        label={t("Description")}
        value={content.description}
        multiline
        rows={4}
        allowEmpty
        onChange={description => void save({ description })}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={t("Topic")}
          value={content.topic ?? ""}
          allowEmpty
          maxLength={60}
          onChange={topic => void save({ topic })}
        />
        <label className="block text-sm">
          <span className="mb-1 block font-label text-foreground">{t("Language")}</span>
          <Select
            aria-label={t("Language")}
            className="w-full"
            value={language}
            onChange={next => void save({ language: next })}
            options={languageOptions}
          />
        </label>
      </div>
      <label className="block text-sm">
        <span className="mb-1 block font-label text-foreground">{t("Course level")}</span>
        <Select
          aria-label={t("Course level")}
          className="w-full"
          value={content.level ?? "beginner"}
          onChange={level => void save({ level })}
          options={[
            { value: "beginner", label: t("Beginner") },
            { value: "intermediate", label: t("Intermediate") },
            { value: "advanced", label: t("Advanced") },
          ]}
        />
      </label>
      <ObjectivesEditor
        objectives={content.objectives ?? []}
        onChange={objectives => void save({ objectives })}
      />
      <CoverUpload onApproved={assetId => void save({ cover_asset_id: assetId })} />
      {saving ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t("Saving course details…")}
        </p>
      ) : null}
    </div>
  );
}
