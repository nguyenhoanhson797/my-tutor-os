import type { PageResult } from "@/shared/contracts/platform";

import { platformFetch } from "./platform";
import {
  cachedRead,
  invalidateCachedReads,
  seedCachedRead,
} from "./reads";

/** The fields every enrollment list/summary row shares. */
export interface EnrollmentListRow {
  id: string;
  course_id: string;
  release_id: string;
  status: string;
}

export function enrollmentListPath(limit = 100): string {
  return `/enrollments?limit=${encodeURIComponent(String(limit))}`;
}

export function enrollmentSummaryPath(limit = 100): string {
  return `/enrollments?summary=true&limit=${encodeURIComponent(String(limit))}`;
}

/** Cached/in-flight-deduped plain enrollment list used by catalog surfaces. */
export function fetchEnrollmentList<
  T extends EnrollmentListRow = EnrollmentListRow,
>(limit = 100, force = false): Promise<PageResult<T>> {
  return cachedRead<PageResult<T>>(enrollmentListPath(limit), { force });
}

/**
 * Cached learner enrollment summaries. The summary row contains every field
 * of the plain list row, so a successful summary read also seeds the plain
 * list cache: opening Discover or My courses after Today no longer repeats the
 * `/enrollments` read.
 */
export function fetchEnrollmentSummaryList<T>(
  limit = 100,
  force = false,
): Promise<PageResult<T>> {
  return cachedRead<PageResult<T>>(enrollmentSummaryPath(limit), { force }).then(
    (result) => {
      if (Array.isArray(result?.items)) {
        seedCachedRead(enrollmentListPath(limit), {
          items: result.items,
          next_cursor: result.next_cursor ?? null,
        });
      }
      return result;
    },
  );
}

/** Enrollment mutations invalidate both the plain list and the summary views. */
export function invalidateEnrollmentReads() {
  invalidateCachedReads("/enrollments");
}

/**
 * Create an enrollment, then invalidate every cached enrollment view so the
 * next list/summary read on any surface sees the new row.
 */
export async function createEnrollment<T extends EnrollmentListRow>(
  releaseId: string,
): Promise<T> {
  const created = await platformFetch<T>("/enrollments", {
    method: "POST",
    body: { release_id: releaseId },
    idempotencyKey: crypto.randomUUID(),
  });
  invalidateEnrollmentReads();
  return created;
}
