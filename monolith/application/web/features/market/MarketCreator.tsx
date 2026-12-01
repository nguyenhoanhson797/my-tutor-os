"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/antd";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";

import { CourseCard } from "./CourseCard";
import type { ListingView, PageResult } from "./types";
import { useCatalogEnrollments } from "./useCatalogEnrollments";

import { AccountNotice } from "@/features/platform/identity/AccountNotice";
import { needsAccount } from "@/features/platform/identity/account";
import { usePlatformSession } from "@/features/platform/identity/SessionProvider";
import { InlineAlert } from "@/shared/ui";
interface CreatorResult extends PageResult<ListingView> {
  creator: { id: string; display_name: string };
}

type CreatorStatus = "loading" | "ready" | "signin" | "missing" | "error";

/**
 * P3 Creator page. The backend's creator route requires an account, so a
 * visitor without one (signed out, or the desktop's local owner) gets the
 * account notice instead of fabricated courses. Only a real 404 claims the
 * creator does not exist; an outage is retryable.
 */
export function MarketCreator({ creatorId }: { creatorId: string }) {
  const { t } = useTranslation();
  const [result, setResult] = useState<CreatorResult | null>(null);
  const [status, setStatus] = useState<CreatorStatus>("loading");
  const [attempt, setAttempt] = useState(0);
  const { session } = usePlatformSession();
  const {
    signedIn,
    sessionStatus,
    enrolledByRelease,
    enrollingId,
    error: enrollError,
    enrollmentsError,
    retryEnrollments,
    enroll,
  } = useCatalogEnrollments();

  useEffect(() => {
    if (sessionStatus === "loading") return;
    if (needsAccount(session)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the session answer is an external system
      setStatus("signin");
      return;
    }
    let active = true;
    setStatus("loading");
    void platformFetch<CreatorResult>(`/catalog/creators/${encodeURIComponent(creatorId)}?limit=24`)
      .then(value => {
        if (!active) return;
        setResult(value);
        setStatus("ready");
      })
      .catch(cause => {
        if (!active) return;
        if (cause instanceof PlatformApiError && (cause.status === 401 || cause.status === 403)) {
          setStatus("signin");
        } else if (cause instanceof PlatformApiError && cause.status === 404) {
          setStatus("missing");
        } else {
          setStatus("error");
        }
      });
    return () => {
      active = false;
    };
  }, [creatorId, sessionStatus, session, attempt]);

  if (status === "signin") {
    return (
      <AccountNotice
        className="py-12"
        message={t("Creator pages live in an account. Sign in to see them here.")}
        returnPath={`/creators/${encodeURIComponent(creatorId)}`}
      />
    );
  }
  if (status === "missing") {
    return (
      <div className="mx-auto max-w-3xl py-12 text-center">
        <h1 className="text-2xl font-strong text-foreground">{t("This creator is not available.")}</h1>
      </div>
    );
  }
  if (status === "error") {
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-12 text-center">
        <h1 className="text-2xl font-strong text-foreground">{t("This creator could not be loaded.")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("The creator service is temporarily unavailable. Try again in a moment.")}
        </p>
        <Button type="primary" onClick={() => setAttempt(value => value + 1)}>
          {t("Retry")}
        </Button>
      </div>
    );
  }
  if (status === "loading" || !result) {
    return <p role="status">{t("Loading creator…")}</p>;
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <header className="flex items-center gap-4">
        <span className="grid size-avatar-4xl shrink-0 place-items-center rounded-full bg-info-surface text-lg font-heading uppercase text-info-foreground">
          {result.creator.display_name.slice(0, 1)}
        </span>
        <div className="min-w-0">
          <p className="text-xs font-strong uppercase tracking-wide text-muted-foreground">
            {t("Creator")}
          </p>
          <h1 className="truncate text-heading-1 text-foreground">
            {result.creator.display_name}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("Courses by {{name}}", { name: result.creator.display_name })}
          </p>
        </div>
      </header>
      {enrollmentsError ? (
        <InlineAlert appearance="surface" tone="warning" role="alert" className="rounded-control border border-border bg-warning-surface p-3 text-sm text-warning-foreground">
          {enrollmentsError}{" "}
          <Button type="link" size="small" className="!px-1" onClick={retryEnrollments}>
            {t("Retry")}
          </Button>
        </InlineAlert>
      ) : null}
      {enrollError ? (
        <InlineAlert appearance="surface" tone="warning" role="alert" className="rounded-control border border-border bg-warning-surface p-3 text-sm text-warning-foreground">
          {enrollError}
        </InlineAlert>
      ) : null}
      {result.items.length ? (
        <section
          aria-label={t("Courses")}
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 market:grid-cols-4"
        >
          {result.items.map(item => (
            <CourseCard
              key={item.id}
              listing={item}
              signedIn={signedIn}
              enrolled={Boolean(item.release_id && enrolledByRelease.has(item.release_id))}
              enrollmentId={item.release_id ? enrolledByRelease.get(item.release_id) : undefined}
              enrolling={enrollingId === item.id}
              onEnroll={listing => void enroll(listing)}
            />
          ))}
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">{t("This creator has no public courses yet.")}</p>
      )}
    </div>
  );
}
