import { Suspense } from "react";
import type { Metadata } from "next";

import { MarketCollection } from "@/features/market/MarketCollection";
import { marketPageMetadata } from "@/features/market/metadata";

export const metadata: Metadata = marketPageMetadata(
  "Curated collection",
  "A hand-picked collection of courses on MyTutorOS.",
);

export default async function CollectionPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return (
    <Suspense fallback={<div aria-busy="true" className="min-h-64" />}>
      <MarketCollection slug={slug} />
    </Suspense>
  );
}
