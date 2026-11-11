"use client";

import { useCallback, useEffect, useState } from "react";

import type { ReleaseSummary } from "@/features/platform/contracts";

import {
  listCourses,
  listMyListings,
  listReleases,
  type ListingView,
  type StudioCourse,
} from "./api";
import { latestRelease as newestRelease } from "./releases/latest";

/** A course the caller can edit, with the release and marketplace state the cards show. */
export interface AuthoredCourse {
  course: StudioCourse;
  latestRelease: ReleaseSummary | null;
  listing: ListingView | null;
}

export type AuthoredStatus = "idle" | "loading" | "ready" | "error";

async function loadAuthoredCourses(): Promise<AuthoredCourse[]> {
  const courses = await listCourses();
  // Listing and release state are advisory: a failed read leaves the course visible without them.
  const listings = await listMyListings().catch(() => ({ items: [], next_cursor: null }));
  const byRelease = new Map(listings.items.map(listing => [listing.release_id, listing]));
  const releases = await Promise.allSettled(courses.items.map(course => listReleases(course.id)));
  return courses.items.map((course, index) => {
    const result = releases[index];
    const latestRelease =
      result && result.status === "fulfilled" ? newestRelease(result.value.items) : null;
    return {
      course,
      latestRelease,
      listing: latestRelease ? byRelease.get(latestRelease.id) ?? null : null,
    };
  });
}

/**
 * The courses the Studio read returns: only ones the caller may edit, so "listed"
 * means "editable". `enabled` false makes no request and stays `idle`.
 */
export function useAuthoredCourses(enabled: boolean): {
  items: AuthoredCourse[];
  status: AuthoredStatus;
  reload: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    attempt: number;
    items: AuthoredCourse[];
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    loadAuthoredCourses().then(
      items => {
        if (active) setResult({ attempt, items, failed: false });
      },
      () => {
        if (active) setResult({ attempt, items: [], failed: true });
      },
    );
    return () => {
      active = false;
    };
  }, [enabled, attempt]);

  const reload = useCallback(() => setAttempt(value => value + 1), []);
  const settled = result?.attempt === attempt;
  const status: AuthoredStatus = !enabled
    ? "idle"
    : !settled
      ? "loading"
      : result.failed
        ? "error"
        : "ready";
  return { items: enabled && result && !result.failed ? result.items : [], status, reload };
}
