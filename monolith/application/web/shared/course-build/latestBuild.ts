import { cachedRead } from "@/shared/api/reads";

export interface LatestBuild {
  build: { id: string; state?: string } | null;
}

export function latestBuildPath(courseId: string): string {
  return `/agent/courses/${encodeURIComponent(courseId)}/build`;
}

/**
 * Latest-build lookup shared by the studio bar entry and the builder build pill.
 *
 * Both surfaces mount together in the studio and ask the same question; the
 * shared read cache answers the second caller from the first request (or the
 * in-flight promise) instead of firing two identical reads.
 */
export function fetchLatestBuild(courseId: string): Promise<LatestBuild> {
  return cachedRead<LatestBuild>(latestBuildPath(courseId));
}
