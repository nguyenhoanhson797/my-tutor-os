"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { loadSession } from "@/shared/api/platform";

import type { EnrollmentSummary } from "./types";

// The enrollment reads/writes live behind the shared read cache; loading that
// module lazily keeps it out of the catalog routes' initial JS (route budgets)
// while the entry and build-pill surfaces share one cached module instance.
let enrollmentsModulePromise: Promise<
  typeof import("@/shared/api/enrollments")
> | undefined;

function loadEnrollmentsModule() {
  enrollmentsModulePromise ??= import("@/shared/api/enrollments");
  return enrollmentsModulePromise;
}

/** Anything the enrollment POST needs: the catalog listing, or an accessible course card. */
export interface EnrollableRelease {
  id: string;
  release_id?: string | null;
}

type SessionStatus = "loading" | "signed-in" | "anonymous";

export interface CatalogEnrollments {
  /** True once a session with a user is known. A failed `/enrollments` load keeps this true. */
  signedIn: boolean;
  /** `loading` until the session answer is known. */
  sessionStatus: SessionStatus;
  enrolledByRelease: ReadonlyMap<string, string>;
  enrollingId: string | null;
  /** Failure of the enrollment POST, if any. */
  error: string;
  /** Failure of the enrollment list, if any. The visitor stays signed in. */
  enrollmentsError: string;
  retryEnrollments: () => void;
  enroll: (listing: EnrollableRelease) => Promise<EnrollmentSummary | null>;
}

export interface CatalogEnrollmentsOptions {
  /**
   * Whether to read `/enrollments?limit=100` for `enrolledByRelease`.
   * Callers that only enroll (My courses, Start learning after publish) pass
   * false so they do not add a second enrollment read beside their own data.
   */
  loadList?: boolean;
}

/**
 * Session-scoped enrollment state shared by every public catalog surface.
 * Anonymous visitors are never sent to `/enrollments`; the catalog stays readable
 * without a session. A transient `/enrollments` failure never downgrades a
 * signed-in learner to anonymous sign-up links — it surfaces a retry instead.
 */
export function useCatalogEnrollments(
  options: CatalogEnrollmentsOptions = {},
): CatalogEnrollments {
  const { loadList = true } = options;
  const { t } = useTranslation();
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>("loading");
  const [enrollments, setEnrollments] = useState<EnrollmentSummary[]>([]);
  const [enrollmentsError, setEnrollmentsError] = useState("");
  const [enrollmentsAttempt, setEnrollmentsAttempt] = useState(0);
  const [enrollingId, setEnrollingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void loadSession()
      .then(session => {
        if (active) setSessionStatus(session.user ? "signed-in" : "anonymous");
      })
      .catch(() => {
        // The session service is unavailable, so the visitor cannot be identified.
        // Browsing still works and the catalog stays anonymous.
        if (active) setSessionStatus("anonymous");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!loadList || sessionStatus !== "signed-in") return;
    let active = true;
    loadEnrollmentsModule()
      .then(({ fetchEnrollmentList }) =>
        fetchEnrollmentList<EnrollmentSummary>(100, enrollmentsAttempt > 0),
      )
      .then(result => {
        if (!active) return;
        setEnrollments(result.items);
        setEnrollmentsError("");
      })
      .catch(cause => {
        if (!active) return;
        // Keep the signed-in assumption: an outage must not show sign-up links.
        setEnrollmentsError(
          cause instanceof Error ? cause.message : t("Your enrollments could not be loaded."),
        );
      });
    return () => {
      active = false;
    };
  }, [loadList, sessionStatus, enrollmentsAttempt, t]);

  const retryEnrollments = useCallback(() => {
    setEnrollmentsError("");
    setEnrollmentsAttempt(value => value + 1);
  }, []);

  const enrolledByRelease = useMemo(() => {
    const map = new Map<string, string>();
    for (const enrollment of enrollments) map.set(enrollment.release_id, enrollment.id);
    return map;
  }, [enrollments]);

  const enroll = useCallback(
    async (listing: EnrollableRelease): Promise<EnrollmentSummary | null> => {
      if (!listing.release_id) return null;
      setEnrollingId(listing.id);
      setError("");
      try {
        const { createEnrollment } = await loadEnrollmentsModule();
        const created = await createEnrollment<EnrollmentSummary>(listing.release_id);
        setEnrollments(previous => [
          ...previous.filter(item => item.release_id !== created.release_id),
          created,
        ]);
        return created;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : t("Enrollment failed. Please try again."));
        return null;
      } finally {
        setEnrollingId(null);
      }
    },
    [t],
  );

  return {
    signedIn: sessionStatus === "signed-in",
    sessionStatus,
    enrolledByRelease,
    enrollingId,
    error,
    enrollmentsError,
    retryEnrollments,
    enroll,
  };
}
