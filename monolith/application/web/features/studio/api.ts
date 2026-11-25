import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import type { CatalogListingView } from "@/shared/contracts/catalog";
import type {
  CourseDraft,
  CourseLicense,
  AssessmentPolicy,
  PageResult,
  ReleaseSummary,
  ValidationIssue,
} from "@/shared/contracts/platform";

/**
 * Local extension types for the 0.4/0.5 authoring fields and the studio
 * endpoints. `features/platform/contracts.ts` still describes the pre-0.4
 * shape; these types are the studio-side contract until it catches up.
 */
export type StudioLevel = "beginner" | "intermediate" | "advanced";
export type StudioVisibility = "private" | "unlisted" | "public";

export interface StudioCourse extends CourseDraft {
  cover_asset_id?: string | null;
  topic?: string;
  level?: StudioLevel;
  language?: string;
  visibility?: StudioVisibility;
}

export interface CourseMetadataPatch {
  title?: string;
  description?: string;
  cover_asset_id?: string | null;
  topic?: string;
  level?: StudioLevel;
  language?: string;
  visibility?: StudioVisibility;
  objectives?: string[];
  license?: CourseLicense;
  assessment_policy?: AssessmentPolicy;
}

export interface ValidationReport {
  valid: boolean;
  issues: ValidationIssue[];
}

export interface ReleaseDiff {
  from_release_id: string;
  to_release_id: string;
  added_block_ids: string[];
  removed_block_ids: string[];
  changed_block_ids: string[];
  outline_changed: boolean;
}

export type AssetStatus = "pending" | "approved" | "rejected";

export interface StudioAsset {
  id: string;
  url: string | null;
  mime_type: string;
  size_bytes: number;
  expires_at: string | null;
  status: AssetStatus;
}

export interface UploadedAsset {
  id: string;
  status: string;
}

export interface GrantView {
  id: string;
  course_id: string;
  scope: string;
  target_id: string | null;
  actions: string[];
  expires_at: string | null;
  revoked_at: string | null;
  token?: string;
}

export interface InviteView {
  id: string;
  course_id: string;
  invited_email: string;
  status: string;
  expires_at: string;
}

export interface ListingView extends CatalogListingView {
  /** Studio listings always resolve a numeric rating from the server. */
  rating_avg: number;
}

export interface StudioPreview extends StudioCourse {}

export interface ListingInput {
  release_id: string;
  category: string;
  language: string;
  topic?: string;
  level?: StudioLevel;
  duration_minutes?: number;
}

export function listCourses(): Promise<PageResult<StudioCourse>> {
  return platformFetch<PageResult<StudioCourse>>("/courses");
}

export function getCourse(courseId: string): Promise<StudioCourse> {
  return platformFetch<StudioCourse>(`/courses/${encodeURIComponent(courseId)}`);
}

/** What removing a course would touch. `archived` keeps learners' progress; `deleted` is permanent. */
export type CourseRemovalMode = "archived" | "deleted";

export interface CourseRemovalCounts {
  releases: number;
  learners: number;
  enrollments: number;
  listings: number;
  grants: number;
  invites: number;
  search_documents: number;
}

export interface CourseRemovalPlan {
  course_id: string;
  title: string;
  mode: CourseRemovalMode;
  counts: CourseRemovalCounts;
}

export interface CourseRemovalResult {
  course_id: string;
  mode: CourseRemovalMode;
  archived: boolean;
  counts: CourseRemovalCounts;
}

/** The plan the confirm dialog shows before anything is removed. Owner or admin only. */
export function getCourseRemoval(courseId: string): Promise<CourseRemovalPlan> {
  return platformFetch<CourseRemovalPlan>(`/courses/${encodeURIComponent(courseId)}/removal`);
}

/** The server decides archive or delete; the client sends no mode. */
export function deleteCourse(courseId: string): Promise<CourseRemovalResult> {
  return platformFetch<CourseRemovalResult>(`/courses/${encodeURIComponent(courseId)}`, {
    method: "DELETE",
  });
}

export function createCourse(title: string): Promise<StudioCourse> {
  return platformFetch<StudioCourse>("/courses", {
    method: "POST",
    body: { title, description: "", modules: [] },
  });
}

export function patchCourse(
  courseId: string,
  revision: number,
  patch: CourseMetadataPatch,
): Promise<StudioCourse> {
  return platformFetch<StudioCourse>(`/courses/${encodeURIComponent(courseId)}`, {
    method: "PATCH",
    revision,
    body: patch,
  });
}

export function validateCourse(courseId: string): Promise<ValidationReport> {
  return platformFetch<ValidationReport>(
    `/courses/${encodeURIComponent(courseId)}/validate`,
    { method: "POST" },
  );
}

export function publishCourse(courseId: string, revision: number) {
  return platformFetch<ReleaseSummary>(
    `/courses/${encodeURIComponent(courseId)}/publish`,
    { method: "POST", revision },
  );
}

export function listReleases(courseId: string): Promise<PageResult<ReleaseSummary>> {
  return platformFetch<PageResult<ReleaseSummary>>(
    `/courses/${encodeURIComponent(courseId)}/releases?limit=25`,
  );
}

export function releaseDiff(
  courseId: string,
  fromReleaseId: string,
  toReleaseId: string,
): Promise<ReleaseDiff> {
  const query = new URLSearchParams({
    from_release_id: fromReleaseId,
    to_release_id: toReleaseId,
  });
  return platformFetch<ReleaseDiff>(
    `/courses/${encodeURIComponent(courseId)}/releases/diff?${query.toString()}`,
  );
}

export function previewDraft(courseId: string): Promise<StudioPreview> {
  return platformFetch<StudioPreview>(`/courses/${encodeURIComponent(courseId)}/preview`);
}

/**
 * The caller's own uploads, unscoped. The backend filters by parent course only
 * when course_id is present, and an upload has no parent until a course PATCH
 * binds it as a cover. Asking with course_id here would hide every fresh upload
 * and deadlock the scan poll.
 */
export function listAssets(cursor?: string | null): Promise<PageResult<StudioAsset>> {
  const query = new URLSearchParams({ mine: "true", limit: "100" });
  if (cursor) query.set("cursor", cursor);
  return platformFetch<PageResult<StudioAsset>>(`/assets?${query.toString()}`);
}

/** Every page of the caller's own uploads, for callers that need all of them at once. */
export async function listMyAssets(): Promise<StudioAsset[]> {
  const all: StudioAsset[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 20; page += 1) {
    const result = await listAssets(cursor);
    all.push(...result.items);
    if (!result.next_cursor) break;
    cursor = result.next_cursor;
  }
  return all;
}

/** Finds one of the caller's uploads across pages, for scan polling. */
export async function findMyAsset(assetId: string): Promise<StudioAsset | null> {
  let cursor: string | null = null;
  for (let page = 0; page < 20; page += 1) {
    const result = await listAssets(cursor);
    const found = result.items.find(item => item.id === assetId);
    if (found) return found;
    if (!result.next_cursor) return null;
    cursor = result.next_cursor;
  }
  return null;
}

export function uploadAsset(file: File): Promise<UploadedAsset> {
  return platformFetch<UploadedAsset>("/assets", {
    method: "POST",
    body: file,
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "X-Filename": file.name,
    },
  });
}

export function requestAssetScan(assetId: string, idempotencyKey: string) {
  return platformFetch<unknown>(`/assets/${encodeURIComponent(assetId)}/scan`, {
    method: "POST",
    idempotencyKey,
  });
}

export function listGrants(courseId: string): Promise<PageResult<GrantView>> {
  return platformFetch<PageResult<GrantView>>(
    `/courses/${encodeURIComponent(courseId)}/grants`,
  );
}

export function createGrant(
  courseId: string,
  scope: "user" | "unlisted",
  targetId?: string,
): Promise<GrantView> {
  return platformFetch<GrantView>(`/courses/${encodeURIComponent(courseId)}/grants`, {
    method: "POST",
    body: {
      scope,
      ...(targetId ? { target_id: targetId } : {}),
      actions: ["course.read", "release.read"],
    },
  });
}

export function revokeGrant(grantId: string): Promise<{ revoked: boolean }> {
  return platformFetch<{ revoked: boolean }>(`/grants/${encodeURIComponent(grantId)}`, {
    method: "DELETE",
  });
}

export function inviteToCourse(courseId: string, email: string): Promise<InviteView> {
  return platformFetch<InviteView>(`/courses/${encodeURIComponent(courseId)}/invites`, {
    method: "POST",
    body: { email, actions: ["course.read", "release.read"] },
  });
}

export function listMyListings(): Promise<PageResult<ListingView>> {
  return platformFetch<PageResult<ListingView>>("/catalog/my-listings?limit=100");
}

export function submitListing(input: ListingInput): Promise<ListingView> {
  return platformFetch<ListingView>("/catalog/listings", {
    method: "POST",
    body: input,
  });
}

export function isNotFound(error: unknown): boolean {
  return error instanceof PlatformApiError && error.status === 404;
}

export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof PlatformApiError) return error.message || fallback;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
