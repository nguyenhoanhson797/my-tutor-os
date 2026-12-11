/**
 * The local half of the marketplace round trip, as the settings page composes it.
 *
 * This file is deliberately outside the marketplace seam (`sections/marketplace/`): the
 * marketplace client and its card import nothing local, and this implementation — the only
 * place that knows both worlds — imports the local API helper and answers the card's
 * `LocalPackageOps` in the local product's own terms (its session cookie, CSRF and tenant
 * handling all stay inside `platformFetch`, exactly as the sharing workspace's export and
 * import already work).
 *
 * - Export: queue `POST /releases/{id}/exports`, wait for the job, then download the result's
 *   bytes from `/packages/results/{id}/download` (the same link the sharing workspace offers).
 * - Import: upload the bytes to quarantine (`POST /assets`), request the safety scan and wait
 *   for its approval, then queue `POST /packages/imports` and wait for the import job's report.
 */
import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import type { Level } from "@/shared/api/marketplace/contract";
import type { LocalCourseOption, LocalPackageOps, LocalReleaseOption } from "@/features/settings/sections/marketplace/publish-install";

interface Job {
  id: string;
  state: string;
  error_code?: string | null;
  result_ref?: { kind: string; id: string } | null;
}

interface CourseRow {
  id: string;
  title: string;
  description?: string;
  language?: string;
  level?: Level;
  topic?: string;
}

interface ReleaseRow {
  id: string;
  release_number?: number;
  title?: string;
}

interface PackageResult {
  course_id?: string;
}

const POLL_ATTEMPTS = 160;
const POLL_INTERVAL_MS = 750;
/** Polls tolerated while a just-enqueued job is still becoming visible (see pollJob). */
const JOB_VISIBILITY_ATTEMPTS = 8;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Wait for a background job the way the sharing workspace's manual refresh does, bounded. */
async function pollJob(jobId: string, label: string): Promise<Job> {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
    let job: Job;
    try {
      job = await platformFetch<Job>(`/jobs/${encodeURIComponent(jobId)}`);
    } catch (error) {
      // Enqueue commits after its response, so the first polls can read not_found for a job
      // that exists. Tolerate that lag briefly; a job that never appears still surfaces.
      if (error instanceof PlatformApiError && error.status === 404 && attempt < JOB_VISIBILITY_ATTEMPTS) {
        await sleep(POLL_INTERVAL_MS);
        continue;
      }
      throw error;
    }
    if (job.state === "succeeded") return job;
    if (job.state === "failed" || job.state === "cancelled") {
      throw new Error(`${label} failed${job.error_code ? ` (${job.error_code})` : ""}.`);
    }
    if (attempt + 1 < POLL_ATTEMPTS) await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`${label} is still running. Try again in a moment.`);
}

function resultIdOf(job: Job, label: string): string {
  if (!job.result_ref?.id) throw new Error(`${label} finished without a result.`);
  return job.result_ref.id;
}

async function listCourses(): Promise<LocalCourseOption[]> {
  const page = await platformFetch<{ items: CourseRow[] }>("/courses");
  return page.items.map(course => ({
    id: course.id,
    title: course.title,
    description: course.description ?? "",
    language: course.language,
    level: course.level,
    topic: course.topic,
  }));
}

async function listReleases(courseId: string): Promise<LocalReleaseOption[]> {
  const page = await platformFetch<{ items: ReleaseRow[] }>(`/courses/${encodeURIComponent(courseId)}/releases?limit=25`);
  return page.items.map(release => ({
    id: release.id,
    label: release.title ?? `Release ${release.release_number ?? ""}`.trim(),
  }));
}

async function exportRelease(releaseId: string): Promise<Uint8Array> {
  const job = await platformFetch<Job>(`/releases/${encodeURIComponent(releaseId)}/exports`, {
    method: "POST",
    idempotencyKey: crypto.randomUUID(),
  });
  const done = await pollJob(job.id, "Export");
  const resultId = resultIdOf(done, "Export");
  // The download is a binary file response (the sharing workspace links to it directly); the
  // shared client's binary read keeps the session handling in the one sanctioned place.
  return platformFetch<Uint8Array>(`/packages/results/${encodeURIComponent(resultId)}/download`, { binary: true });
}

async function importPackage(bytes: Uint8Array): Promise<{ courseId: string | null }> {
  const copy = bytes.slice();
  const upload = await platformFetch<{ id: string; status: string }>("/assets", {
    method: "POST",
    body: new Blob([copy.buffer as ArrayBuffer], { type: "application/zip" }),
    headers: { "X-Filename": "marketplace.coursepkg" },
  });
  const scan = await platformFetch<Job>(`/assets/${encodeURIComponent(upload.id)}/scan`, {
    method: "POST",
    idempotencyKey: `scan:${upload.id}`,
  });
  await pollJob(scan.id, "Safety scan");
  const asset = await platformFetch<{ status?: string }>(`/assets/${encodeURIComponent(upload.id)}`);
  if (asset.status !== undefined && asset.status !== "approved") {
    throw new Error("The package has not passed its safety scan, so it was not imported.");
  }
  const job = await platformFetch<Job>("/packages/imports", {
    method: "POST",
    idempotencyKey: crypto.randomUUID(),
    body: { upload_id: upload.id },
  });
  const done = await pollJob(job.id, "Import");
  const result = await platformFetch<PackageResult>(`/packages/results/${encodeURIComponent(resultIdOf(done, "Import"))}`);
  return { courseId: result.course_id ?? null };
}

/** The local product's contribution to the marketplace publish/install round trip. */
export const localPackageOps: LocalPackageOps = {
  listCourses,
  listReleases,
  exportRelease,
  importPackage,
};
