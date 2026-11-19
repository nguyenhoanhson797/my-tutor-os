"use client";

import { useCallback, useEffect, useState } from "react";

import type { AuthoredStatus } from "../useAuthoredCourses";
import { listMyListings, listPaths, type PathListingView, type PathSummary } from "./api";

async function loadAuthoredPaths(): Promise<{ paths: PathSummary[]; listings: PathListingView[] }> {
  const page = await listPaths();
  // Listing state is advisory for the rows; a failed read leaves the paths visible without it.
  const mine = await listMyListings().catch(() => ({ items: [], next_cursor: null }));
  return { paths: page.items, listings: mine.items };
}

/**
 * The paths the Studio read returns: the caller's own, so "listed" means "editable".
 * `enabled` false makes no request and stays `idle`.
 */
export function useAuthoredPaths(enabled: boolean): {
  paths: PathSummary[];
  listings: PathListingView[];
  status: AuthoredStatus;
  reload: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    attempt: number;
    paths: PathSummary[];
    listings: PathListingView[];
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    loadAuthoredPaths().then(
      loaded => {
        if (active) setResult({ attempt, ...loaded, failed: false });
      },
      () => {
        if (active) setResult({ attempt, paths: [], listings: [], failed: true });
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
  const usable = enabled && result && !result.failed ? result : null;
  return { paths: usable?.paths ?? [], listings: usable?.listings ?? [], status, reload };
}
