/**
 * The publish and install flows, composed from the marketplace client and the local product.
 *
 * The marketplace module itself stays pure: it knows the contract, never the local API. The
 * local half (export a release, import a package) arrives here as `LocalPackageOps`, supplied
 * by the settings page that composes this card, because the composition root is the one place
 * that may know both worlds. These flows only sequence the two sides:
 *
 * - publish: export the local release first (so a failed export creates no listing), then
 *   `submitListing` (which creates the marketplace release under the local release id), then
 *   `uploadReleasePackage` with the exported bytes unchanged. If the upload fails after the
 *   listing exists, `onSubmitted` has already reported it and `attachReleasePackage` retries
 *   the upload alone — resubmitting would only meet the one-live-listing rule.
 * - install: take the canonical statements first, then the bytes, verify both against the
 *   build's pinned signing key (`verify.ts`), and only then hand the bytes to the local
 *   importer. A verification refusal therefore never reaches the local product.
 */
import type { MarketplaceSigningKey } from "@/shared/api/marketplace/config";
import type { MarketplaceClient } from "@/shared/api/marketplace/client";
import type { Level, ListingSubmission, OwnerListing, StoredPackage } from "@/shared/api/marketplace/contract";
import { verifyEntitlementPackage } from "@/shared/api/marketplace/verify";

/** A local course the publish form can offer. */
export interface LocalCourseOption {
  id: string;
  title: string;
  description: string;
  language?: string;
  level?: Level;
  topic?: string;
}

/** A local release of a course, offered for publishing. */
export interface LocalReleaseOption {
  id: string;
  label: string;
}

/** What the local product contributes to the round trip. Implemented outside the marketplace seam. */
export interface LocalPackageOps {
  listCourses(): Promise<LocalCourseOption[]>;
  listReleases(courseId: string): Promise<LocalReleaseOption[]>;
  /** Export one local release and answer its `.coursepkg` bytes. */
  exportRelease(releaseId: string): Promise<Uint8Array>;
  /** Import downloaded package bytes locally; answers the imported course, when the importer names one. */
  importPackage(bytes: Uint8Array): Promise<{ courseId: string | null }>;
}

export interface PublishInput {
  courseId: string;
  submission: ListingSubmission;
}

/** Attach a freshly exported package to a release. The retry path after a failed upload. */
export async function attachReleasePackage(
  client: MarketplaceClient,
  local: LocalPackageOps,
  releaseId: string,
): Promise<StoredPackage> {
  const bytes = await local.exportRelease(releaseId);
  return client.uploadReleasePackage(releaseId, bytes);
}

/** Publish one local course release: export, submit the listing, upload the package. */
export async function publishCourse(
  client: MarketplaceClient,
  local: LocalPackageOps,
  input: PublishInput,
  onSubmitted?: (listing: OwnerListing) => void,
): Promise<{ listing: OwnerListing; stored: StoredPackage }> {
  const bytes = await local.exportRelease(input.submission.release_id);
  const listing = await client.submitListing(input.courseId, input.submission);
  onSubmitted?.(listing);
  const stored = await client.uploadReleasePackage(input.submission.release_id, bytes);
  return { listing, stored };
}

/**
 * Install one entitlement: statements, bytes, verification, local import — in that order, and
 * the import only when verification passed.
 */
export async function installEntitlement(
  client: MarketplaceClient,
  local: LocalPackageOps,
  entitlementId: string,
  trustedKey: MarketplaceSigningKey | null,
): Promise<{ courseId: string | null }> {
  const statements = await client.getEntitlementPackageStatements(entitlementId);
  const bytes = await client.getEntitlementPackageBytes(entitlementId);
  await verifyEntitlementPackage(bytes, statements, trustedKey);
  return local.importPackage(bytes);
}
