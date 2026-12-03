"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/shared/ui/antd";
import { InlineAlert, PageContainer, PageHeader } from "@/shared/ui";
import { PlatformApiError, platformFetch } from "@/shared/api/platform";

import { CourseGrid } from "./CourseGrid";
import type { CollectionDetailResult } from "./types";
import { useCatalogEnrollments } from "./useCatalogEnrollments";

type CollectionStatus = "loading" | "ready" | "missing" | "error";

/**
 * One public collection page (`GET /catalog/collections/{slug}`). Only a real
 * 404 claims the collection does not exist; an outage is retryable. The item
 * grid uses the same cards as Discover, so a collection never introduces a
 * second card layout.
 */
export function MarketCollection({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<CollectionStatus>("loading");
  const [result, setResult] = useState<CollectionDetailResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const {
    signedIn,
    enrolledByRelease,
    enrollingId,
    error: enrollError,
    enrollmentsError,
    retryEnrollments,
    enroll,
  } = useCatalogEnrollments();

  useEffect(() => {
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the request below is the external system this state mirrors
    setStatus("loading");
    void platformFetch<CollectionDetailResult>(
      `/catalog/collections/${encodeURIComponent(slug)}?limit=48`,
    )
      .then(value => {
        if (!active) return;
        setResult(value);
        setStatus("ready");
      })
      .catch(cause => {
        if (!active) return;
        setStatus(cause instanceof PlatformApiError && cause.status === 404 ? "missing" : "error");
      });
    return () => {
      active = false;
    };
  }, [slug, attempt]);

  if (status === "missing") {
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-12 text-center">
        <h1 className="text-2xl font-strong text-foreground">
          {t("This collection is not available.")}
        </h1>
        <Link href="/discover" className="text-brand-text hover:underline">
          {t("Back to Discover")}
        </Link>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-12 text-center">
        <h1 className="text-2xl font-strong text-foreground">
          {t("This collection could not be loaded.")}
        </h1>
        <Button onClick={() => setAttempt(value => value + 1)}>{t("Retry")}</Button>
      </div>
    );
  }

  if (status === "loading") {
    return <p role="status" className="py-12 text-center text-sm text-muted-foreground">{t("Loading…")}</p>;
  }

  const collection = result?.collection;
  const items = result?.items ?? [];

  return (
    <PageContainer className="space-y-6">
      <PageHeader
        className="pb-0"
        eyebrow={t("Curated collection")}
        title={collection?.title ?? ""}
        description={collection?.description || undefined}
        actions={
          <Link href="/discover" className="text-sm font-label text-brand-text hover:underline">
            {t("Back to Discover")}
          </Link>
        }
      />

      {enrollmentsError ? (
        <InlineAlert appearance="surface" tone="warning">
          {enrollmentsError}{" "}
          <Button type="link" size="small" className="!px-1" onClick={retryEnrollments}>
            {t("Retry")}
          </Button>
        </InlineAlert>
      ) : null}
      {enrollError ? <InlineAlert appearance="surface" tone="warning">{enrollError}</InlineAlert> : null}

      <CourseGrid
        items={items}
        signedIn={signedIn}
        enrolledByRelease={enrolledByRelease}
        enrollingId={enrollingId}
        onEnroll={listing => void enroll(listing)}
      />
    </PageContainer>
  );
}
