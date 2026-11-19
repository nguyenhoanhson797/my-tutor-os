"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Input, Radio, Rate } from "@/shared/ui/antd";

import type { ReviewView } from "./types";

export interface ReviewFormProps {
  listingId: string;
  onSubmitted: (review: ReviewView) => void;
  onError: (message: string) => void;
  submit: (path: string, options: { method: "POST"; body: unknown }) => Promise<unknown>;
}

/** Review form. The server enforces enrollment and one-review-per-learner; this is the UI half. */
export function ReviewForm({ listingId, onSubmitted, onError, submit }: ReviewFormProps) {
  const { t } = useTranslation();
  const [rating, setRating] = useState(5);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const created = (await submit(`/catalog/listings/${encodeURIComponent(listingId)}/reviews`, {
        method: "POST",
        body: { rating, text: text.trim() },
      })) as ReviewView;
      onSubmitted(created);
      setText("");
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : t("Review could not be saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="market-review-form-heading" className="space-y-3 rounded-card border border-border bg-card p-card">
      <h3 id="market-review-form-heading" className="text-base font-strong text-foreground">
        {t("Write a review")}
      </h3>
      <div>
        <span className="block text-sm font-label text-foreground">{t("Your rating")}</span>
        <div className="flex items-center gap-3">
          <Rate
            value={rating}
            onChange={setRating}
            allowClear={false}
            aria-label={t("Your rating")}
            style={{ color: "var(--color-star)" }}
          />
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {t("{{rating}} out of 5", { rating })}
          </span>
        </div>
      </div>
      <label htmlFor="market-review-text" className="block text-sm font-label text-foreground">
        {t("Review")}
      </label>
      <Input.TextArea
        id="market-review-text"
        value={text}
        onChange={event => setText(event.target.value)}
        maxLength={2000}
        rows={4}
      />
      <Button type="primary" loading={busy} disabled={!text.trim()} onClick={() => void save()}>
        {t("Submit review")}
      </Button>
    </section>
  );
}

const REPORT_REASONS = [
  { value: "copyright", label: "Copyright" },
  { value: "unsafe", label: "Unsafe content" },
  { value: "misleading", label: "Misleading" },
  { value: "abuse", label: "Abuse" },
  { value: "other", label: "Other" },
];

export interface ReportFormProps {
  listingId: string;
  onError: (message: string) => void;
  submit: (path: string, options: { method: "POST"; body: unknown }) => Promise<unknown>;
}

/** Reactive moderation starts here (spec C11): any signed-in visitor can report a listing. */
export function ReportForm({ listingId, onError, submit }: ReportFormProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("copyright");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function save() {
    setBusy(true);
    setStatus("");
    try {
      await submit("/moderation/reports", {
        method: "POST",
        body: { listing_id: listingId, reason, description: description.trim() },
      });
      setDescription("");
      setStatus(t("Report submitted for review."));
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : t("Report could not be submitted."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="market-report-heading" className="space-y-3 rounded-card border border-border bg-card p-card">
      <h2 id="market-report-heading" className="text-base font-strong text-foreground">
        {t("Report this course")}
      </h2>
      <fieldset>
        <legend className="block text-sm font-label text-foreground">{t("Reason")}</legend>
        <Radio.Group
          value={reason}
          onChange={event => setReason(String(event.target.value))}
          options={REPORT_REASONS.map(option => ({ value: option.value, label: t(option.label) }))}
          className="!mt-2 !flex !flex-wrap !gap-x-4 !gap-y-1"
        />
      </fieldset>
      <label htmlFor="market-report-description" className="block text-sm font-label text-foreground">
        {t("Description")}
      </label>
      <Input.TextArea
        id="market-report-description"
        value={description}
        onChange={event => setDescription(event.target.value)}
        maxLength={2000}
        rows={3}
      />
      {status ? (
        <p role="status" className="text-sm text-success">
          {status}
        </p>
      ) : null}
      <Button loading={busy} disabled={!description.trim()} onClick={() => void save()}>
        {t("Submit report")}
      </Button>
    </section>
  );
}
