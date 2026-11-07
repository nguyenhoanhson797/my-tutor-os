import type { CourseDraftStatus } from "./draft/useCourseDraft";

/**
 * Statuses where the frozen T2.1 controller refuses new work: a rejected batch
 * (422), an unrebaseable conflict (412), or a non-retryable load/save error.
 * The UI disables write actions and shows DraftStatusBanner instead.
 */
export const BLOCKED_DRAFT_STATUSES: ReadonlySet<CourseDraftStatus> = new Set([
  "invalid",
  "conflict",
  "error",
]);

export function draftBlocked(status: CourseDraftStatus): boolean {
  return BLOCKED_DRAFT_STATUSES.has(status);
}
