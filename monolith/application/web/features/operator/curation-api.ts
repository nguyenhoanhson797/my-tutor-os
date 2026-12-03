import { platformFetch } from "@/shared/api/platform";

import type {
  OperatorCollection,
  OperatorCollectionDetail,
  OperatorCollectionList,
  OperatorFeaturedResult,
} from "./curation-types";

/**
 * The operator curation calls, one place so the Curation tab and its tests
 * agree on the paths. Every route already exists in
 * `application/mytutoros/platform/catalog/curation.py`; this is UI only.
 */

export function listFeatured(): Promise<OperatorFeaturedResult> {
  return platformFetch<OperatorFeaturedResult>("/platform-admin/catalog/featured?limit=50");
}

/** `PUT` replaces the whole ordered list; the body is the operator's order, first to last. */
export function replaceFeatured(listingIds: string[]): Promise<OperatorFeaturedResult> {
  return platformFetch<OperatorFeaturedResult>("/platform-admin/catalog/featured", {
    method: "PUT",
    body: { listing_ids: listingIds },
  });
}

export function listCollections(): Promise<OperatorCollectionList> {
  return platformFetch<OperatorCollectionList>("/platform-admin/catalog/collections?limit=100");
}

export interface CollectionInput {
  slug: string;
  title: string;
  description?: string;
  cover_url?: string | null;
}

export function createCollection(input: CollectionInput): Promise<OperatorCollection> {
  return platformFetch<OperatorCollection>("/platform-admin/catalog/collections", {
    method: "POST",
    body: input,
  });
}

export interface CollectionPatch {
  title?: string;
  description?: string;
  cover_url?: string | null;
  position?: number;
}

export function updateCollection(
  collectionId: string,
  patch: CollectionPatch,
): Promise<OperatorCollection> {
  return platformFetch<OperatorCollection>(
    `/platform-admin/catalog/collections/${encodeURIComponent(collectionId)}`,
    { method: "PATCH", body: patch },
  );
}

export function deleteCollection(collectionId: string): Promise<{ deleted: boolean }> {
  return platformFetch<{ deleted: boolean }>(
    `/platform-admin/catalog/collections/${encodeURIComponent(collectionId)}`,
    { method: "DELETE" },
  );
}

/** `PUT` replaces the collection's items; the body order is the displayed order. */
export function replaceCollectionItems(
  collectionId: string,
  listingIds: string[],
): Promise<OperatorCollectionDetail> {
  return platformFetch<OperatorCollectionDetail>(
    `/platform-admin/catalog/collections/${encodeURIComponent(collectionId)}/items`,
    { method: "PUT", body: { listing_ids: listingIds } },
  );
}

export function publishCollection(collectionId: string): Promise<OperatorCollection> {
  return platformFetch<OperatorCollection>(
    `/platform-admin/catalog/collections/${encodeURIComponent(collectionId)}/publish`,
    { method: "POST" },
  );
}

export function unpublishCollection(collectionId: string): Promise<OperatorCollection> {
  return platformFetch<OperatorCollection>(
    `/platform-admin/catalog/collections/${encodeURIComponent(collectionId)}/unpublish`,
    { method: "POST" },
  );
}

/** The operator's own read of one collection, published or draft (`collection_detail`). */
export function readCollection(slug: string): Promise<OperatorCollectionDetail> {
  return platformFetch<OperatorCollectionDetail>(
    `/catalog/collections/${encodeURIComponent(slug)}?limit=100`,
  );
}
