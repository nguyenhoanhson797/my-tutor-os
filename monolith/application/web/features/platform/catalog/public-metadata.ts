import { resolveBackendApiBase } from "@/lib/backend-runtime-config";

interface PublicListingMetadata {
  listing?: { title?: unknown; description?: unknown };
}

/**
 * Server-rendered metadata for one public listing.
 *
 * This is the only product call outside `platformFetch`, and it lives here because Next
 * builds `<head>` before the browser module exists. It reads the same public catalog
 * route as the page, anonymous, and never returns anything but the title and description.
 * Any failure returns null so the page falls back to static metadata.
 */
export async function fetchPublicListingMetadata(
  listingId: string,
): Promise<{ title: string; description: string } | null> {
  try {
    const response = await fetch(
      `${resolveBackendApiBase()}/api/v1/catalog/listings/${encodeURIComponent(listingId)}`,
      { headers: { Accept: "application/json" }, cache: "no-store" },
    );
    if (!response.ok) return null;
    const data = (await response.json()) as PublicListingMetadata;
    const title = typeof data.listing?.title === "string" ? data.listing.title.trim() : "";
    if (!title) return null;
    const description =
      typeof data.listing?.description === "string" ? data.listing.description.trim() : "";
    return { title, description };
  } catch {
    return null;
  }
}
