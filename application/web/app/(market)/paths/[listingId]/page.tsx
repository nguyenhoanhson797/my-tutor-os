import { Suspense } from "react";
import type { Metadata } from "next";

import { PathDetail } from "@/features/market/PathDetail";
import { pathListingPageMetadata } from "@/features/market/metadata";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ listingId: string }>;
}): Promise<Metadata> {
  const { listingId } = await params;
  return pathListingPageMetadata(listingId);
}

export default async function PathDetailPage({ params }: { params: Promise<{ listingId: string }> }) {
  const { listingId } = await params;
  return (
    <Suspense fallback={<div aria-busy="true" className="min-h-64" />}>
      <PathDetail listingId={listingId} />
    </Suspense>
  );
}
