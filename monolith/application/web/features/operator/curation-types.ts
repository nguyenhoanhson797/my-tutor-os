/** Curation shapes from `application/mytutoros/platform/catalog/curation.py`. */

/**
 * The part of a catalog listing the curation surface reads. The admin routes
 * return the full `listing_view`; declaring only what the pickers and rows show
 * keeps this module free of the public market types.
 */
export interface CurationListing {
  id: string;
  title: string;
  creator?: { id: string | null; display_name: string | null } | null;
}

/** One operator-curated featured slot; `position` is the operator's order. */
export interface OperatorFeaturedEntry {
  position: number;
  listing: CurationListing;
}

export interface OperatorFeaturedResult {
  items: OperatorFeaturedEntry[];
  next_cursor: string | null;
}

/** A collection as the operator list returns it (`collection_view`). */
export interface OperatorCollection {
  id: string;
  slug: string;
  title: string;
  description: string;
  cover_url: string | null;
  published: boolean;
  position: number;
  item_count: number;
  created_at: string;
  updated_at: string;
}

export interface OperatorCollectionList {
  items: OperatorCollection[];
  next_cursor: string | null;
}

/** `GET /catalog/collections/{slug}` as the operator sees it, items included. */
export interface OperatorCollectionDetail {
  collection: OperatorCollection;
  items: CurationListing[];
  next_cursor: string | null;
}

/** An approved listing the operator can pick into the featured list or a collection. */
export type CurationCandidate = CurationListing;
