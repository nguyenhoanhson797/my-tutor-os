"use client";

import { useTranslation } from "react-i18next";
import { Alert, Skeleton, Select, Tag } from "@/shared/ui/antd";
import { UploadCloud } from "lucide-react";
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

  return (
    <div className="space-y-2">
      <span className="block text-sm font-medium text-[var(--foreground)]">{t("Cover image")}</span>
      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm hover:border-[var(--primary)]">
        <UploadCloud className="h-4 w-4" aria-hidden="true" />
        {t("Upload cover")}
        <input
          type="file"
          accept="image/png,image/jpeg"
          className="sr-only"
          aria-label={t("Upload cover")}
          onChange={event => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
            event.target.value = "";
          }}
        />
      </label>
      {state === "uploading" || state === "scanning" ? <Tag color="gold">{t("Scanning")}</Tag> : null}
      {state === "approved" && asset?.url ? (
        <div>
          <Tag color="green">{t("Approved")}</Tag>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={asset.url}
            alt={t("Course cover preview")}
            className="mt-2 max-h-40 rounded-lg object-cover"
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

  return (
    <div className="mx-auto max-w-3xl space-y-5 rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
      <header>
        <h2 className="text-lg font-semibold text-[var(--foreground)]">{t("Course details")}</h2>
        <p className="text-sm text-[var(--muted-foreground)]">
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
        <TextField
          label={t("Language")}
          value={content.language ?? "en"}
          maxLength={20}
          onChange={language => void save({ language })}
        />
      </div>
      <label className="block text-sm">
        <span className="mb-1 block font-medium text-[var(--foreground)]">{t("Course level")}</span>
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
        <p role="status" className="text-xs text-[var(--muted-foreground)]">
          {t("Saving course details…")}
        </p>
      ) : null}
    </div>
  );
}
