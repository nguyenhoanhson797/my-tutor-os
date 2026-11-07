import type { ReleaseSummary } from "@/features/platform/contracts";

/**
 * Releases come back in server (id) order, not newest-first. The live version
 * is the highest release number, with the publish time as the tie-break.
 */
export function latestRelease(items: ReleaseSummary[]): ReleaseSummary | null {
  const sorted = [...items].sort(
    (left, right) =>
      right.release_number - left.release_number ||
      Date.parse(right.published_at) - Date.parse(left.published_at),
  );
  return sorted[0] ?? null;
}
