import type { Metadata } from "next";

import { serverT } from "@/i18n/server";
import { fetchPublicListingMetadata } from "@/features/platform/catalog/public-metadata";

/** Static page metadata. `<head>` renders on the server, so it uses the server translator. */
export function marketPageMetadata(titleKey: string, descriptionKey: string): Metadata {
  const title = serverT(titleKey);
  const description = serverT(descriptionKey);
  return {
    title: `${title} | MyTutorOS`,
    description,
    openGraph: {
      title: `${title} | MyTutorOS`,
      description,
      siteName: "MyTutorOS",
    },
  };
}

/**
 * Server-rendered metadata for one public listing.
 *
 * The anonymous catalog read itself lives in `features/platform/catalog/public-metadata`,
 * the one product call that cannot go through `platformFetch` because Next builds `<head>`
 * before the browser module exists. A missing listing falls back to static page metadata.
 */
export async function listingPageMetadata(listingId: string): Promise<Metadata> {
  const listing = await fetchPublicListingMetadata(listingId);
  if (!listing) return marketPageMetadata("Course details", "View this course on MyTutorOS.");
  return {
    title: `${listing.title} | MyTutorOS`,
    description: listing.description || serverT("View this course on MyTutorOS."),
    openGraph: {
      title: `${listing.title} | MyTutorOS`,
      description: listing.description,
      siteName: "MyTutorOS",
    },
  };
}

/** Same public read, for a learning path listing at `app/(market)/paths/[listingId]`. */
export async function pathListingPageMetadata(listingId: string): Promise<Metadata> {
  const listing = await fetchPublicListingMetadata(listingId);
  if (!listing) return marketPageMetadata("Learning path", "Follow this learning path on MyTutorOS.");
  return {
    title: `${listing.title} | MyTutorOS`,
    description: listing.description || serverT("Follow this learning path on MyTutorOS."),
    openGraph: {
      title: `${listing.title} | MyTutorOS`,
      description: listing.description,
      siteName: "MyTutorOS",
    },
  };
}
