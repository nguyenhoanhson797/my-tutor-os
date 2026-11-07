/**
 * API access for learning-path authoring. Mirrors the platform contract in
 * `mytutoros/platform/paths/{schemas,router,service}.py`: ordered course
 * releases, If-Match revisions on PATCH, and the catalog listing that
 * publishes a path (POST /catalog/listings with kind "path").
 */
import { platformFetch } from "@/features/platform/api";
import type { PageResult, ReleaseSummary } from "@/features/platform/contracts";

import type { StudioCourse, StudioLevel, StudioVisibility } from "../api";

export type { StudioCourse, StudioLevel, StudioVisibility };
export type { ReleaseSummary };

/** The backend hard limit; PATCH replaces items as one list of at most 30. */
export const PATH_MAX_ITEMS = 30;

export interface PathCreator {
  id: string;
  display_name: string;
}

export interface PathSummary {
  id: string;
  title: string;
  description: string;
  topic: string;
  level: StudioLevel;
  visibility: StudioVisibility;
  revision: number;
  item_count: number;
  creator: PathCreator | null;
  created_at: string;
  updated_at: string;
}

export interface PathItemCourse {
  title: string;
  description: string;
  duration_minutes: number;
  lesson_count: number;
  assessment_count: number;
  listing_id: string | null;
}

export interface PathItemView {
  position: number;
  hidden: boolean;
  note: string | null;
  /** Present only for callers that manage the path. */
  release_id?: string;
  /** Absent when the item is hidden from this viewer. */
  course?: PathItemCourse;
}

export interface PathDetail extends PathSummary {
  cover_asset_id: string | null;
  items: PathItemView[];
  hidden_item_count: number;
  viewer_can_edit: boolean;
  owner_id?: string;
}

export interface PathItemInput {
  release_id: string;
  note: string | null;
}

export interface PathPatch {
  title?: string;
  description?: string;
  cover_asset_id?: string | null;
  topic?: string;
  level?: StudioLevel;
  visibility?: StudioVisibility;
  items?: PathItemInput[];
}

export interface PathListingView {
  id: string;
  kind: "course" | "path";
  title: string;
  state: string;
  release_id?: string | null;
  path_id?: string | null;
}

/** One failed automated check from a rejected listing submission. */
export interface ListingCheck {
  code: string;
  path: string;
  message: string;
}

export function listPaths(): Promise<PageResult<PathSummary>> {
  return platformFetch<PageResult<PathSummary>>("/paths", {});
}

export interface CreatePathInput {
  title: string;
  description: string;
  topic: string;
  level: StudioLevel;
  visibility: StudioVisibility;
  items: PathItemInput[];
}

export function createPath(input: CreatePathInput): Promise<PathDetail> {
  return platformFetch<PathDetail>("/paths", { method: "POST", body: input });
}

export function getPath(pathId: string): Promise<PathDetail> {
  return platformFetch<PathDetail>(`/paths/${encodeURIComponent(pathId)}`, {});
}

export function patchPath(
  pathId: string,
  revision: number,
  patch: PathPatch,
): Promise<PathDetail> {
  return platformFetch<PathDetail>(`/paths/${encodeURIComponent(pathId)}`, {
    method: "PATCH",
    revision,
    body: patch,
  });
}

export function deletePath(pathId: string): Promise<{ deleted: boolean }> {
  return platformFetch<{ deleted: boolean }>(`/paths/${encodeURIComponent(pathId)}`, {
    method: "DELETE",
  });
}

export function listMyListings(): Promise<PageResult<PathListingView>> {
  return platformFetch<PageResult<PathListingView>>("/catalog/my-listings?limit=100", {});
}

export interface SubmitPathListingInput {
  path_id: string;
  category: string;
  language: string;
}

export function submitPathListing(
  input: SubmitPathListingInput,
): Promise<PathListingView> {
  return platformFetch<PathListingView>("/catalog/listings", {
    method: "POST",
    body: { kind: "path", ...input },
  });
}

export function withdrawListing(listingId: string): Promise<PathListingView> {
  return platformFetch<PathListingView>(
    `/catalog/listings/${encodeURIComponent(listingId)}`,
    { method: "DELETE" },
  );
}

/** The author's own courses; the picker verifies releases per course itself. */
export function listAuthorCourses(): Promise<PageResult<StudioCourse>> {
  return platformFetch<PageResult<StudioCourse>>("/courses", {});
}

/**
 * A course's releases. The picker asks for up to 100 so an author with a long
 * history still sees their newest release as the addable one.
 */
export function listCourseReleases(courseId: string): Promise<PageResult<ReleaseSummary>> {
  return platformFetch<PageResult<ReleaseSummary>>(
    `/courses/${encodeURIComponent(courseId)}/releases?limit=100`,
    {},
  );
}

/** A live listing is one that still holds the path: not withdrawn or removed. */
export function livePathListing(
  listings: PathListingView[],
  pathId: string,
): PathListingView | null {
  return (
    listings.find(
      listing => listing.kind === "path" && listing.path_id === pathId && listing.state !== "removed",
    ) ?? null
  );
}

/** Local editing shape for one ordered step in the path editor. */
export interface EditorItem {
  release_id: string;
  note: string | null;
  title: string;
  course: PathItemCourse | null;
}

export function editorItemsFromDetail(detail: PathDetail): EditorItem[] {
  return detail.items
    .filter(item => !item.hidden && typeof item.release_id === "string")
    .map(item => ({
      release_id: item.release_id as string,
      note: item.note ?? null,
      title: item.course?.title ?? "",
      course: item.course ?? null,
    }));
}

function normalizedNote(note: string | null): string | null {
  const trimmed = note?.trim();
  return trimmed ? trimmed : null;
}

/** The wire shape of the ordered items; an empty note is sent as null. */
export function itemsToInput(items: EditorItem[]): PathItemInput[] {
  return items.map(item => ({
    release_id: item.release_id,
    note: normalizedNote(item.note),
  }));
}

/** Order-and-notes fingerprint used for the unsaved-changes indicator. */
export function itemsSignature(items: EditorItem[]): string {
  return JSON.stringify(items.map(item => [item.release_id, normalizedNote(item.note)]));
}
