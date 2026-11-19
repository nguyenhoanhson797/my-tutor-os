"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, Input, Tag } from "@/shared/ui/antd";
import { Store } from "lucide-react";

import { listingStateLabel } from "../labels";
import type { ListingCheck, PathListingView } from "./api";

export interface PublishCardProps {
  listing: PathListingView | null;
  publishing: boolean;
  withdrawing: boolean;
  publishError: string;
  checks: ListingCheck[];
  onSubmit: (category: string, language: string) => void;
  onWithdraw: () => void;
}

/**
 * The marketplace side of a path: an automated check gate on submit, the live
 * state once approved, and the withdraw action that must run before a listed
 * path can be deleted.
 */
export function PublishCard({
  listing,
  publishing,
  withdrawing,
  publishError,
  checks,
  onSubmit,
  onWithdraw,
}: PublishCardProps) {
  const { t } = useTranslation();
  const [category, setCategory] = useState("technology");
  const [language, setLanguage] = useState("en");

  return (
    <Card>
      <div className="flex items-start gap-3">
        <span className="rounded-control bg-accent p-2 text-brand-soft-foreground">
          <Store className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h2 className="text-base font-strong text-foreground">
              {t("Marketplace listing")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t(
                "Submitting runs the automated checks. Once it is live, learners find the path in the marketplace.",
              )}
            </p>
          </div>

          {listing ? (
            <div className="space-y-2">
              <p className="text-sm font-label text-foreground">
                {t("Listing: {{state}}", { state: listingStateLabel(listing.state, t) })}
              </p>
              {listing.state === "approved" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/paths/${listing.id}`}
                    className="text-sm font-label text-brand-text underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {t("View in the marketplace")}
                  </Link>
                  <Button size="small" loading={withdrawing} onClick={onWithdraw}>
                    {t("Take listing down")}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              <p>
                <Tag>{t("Not listed")}</Tag>
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="path-listing-category" className="text-sm font-label">
                    {t("Category")}
                  </label>
                  <Input
                    id="path-listing-category"
                    value={category}
                    maxLength={80}
                    onChange={event => setCategory(event.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="path-listing-language" className="text-sm font-label">
                    {t("Language")}
                  </label>
                  <Input
                    id="path-listing-language"
                    value={language}
                    maxLength={20}
                    onChange={event => setLanguage(event.target.value)}
                  />
                </div>
              </div>
              <Button
                type="primary"
                loading={publishing}
                onClick={() => onSubmit(category.trim(), language.trim())}
              >
                {t("Submit listing")}
              </Button>
            </div>
          )}

          {checks.length > 0 ? (
            <Alert
              type="error"
              showIcon
              message={t("Listing checks did not pass:")}
              description={
                <ul className="list-disc pl-5">
                  {checks.map((check, index) => (
                    <li key={`${check.code}-${index}`}>{check.message}</li>
                  ))}
                </ul>
              }
            />
          ) : publishError ? (
            <Alert type="error" showIcon message={publishError} />
          ) : null}
        </div>
      </div>
    </Card>
  );
}
