import { Suspense } from "react";
import type { Metadata } from "next";

import { MarketCourseDetail } from "@/features/market/MarketCourseDetail";
import { listingPageMetadata } from "@/features/market/metadata";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ listingId: string }>;
}): Promise<Metadata> {
  const { listingId } = await params;
  return listingPageMetadata(listingId);
}

export default async function CourseDetailPage({ params }: { params: Promise<{ listingId: string }> }) {
  const { listingId } = await params;
  return (
    <Suspense fallback={<div aria-busy="true" className="min-h-64" />}>
      <MarketCourseDetail listingId={listingId} />
    </Suspense>
  );
}
