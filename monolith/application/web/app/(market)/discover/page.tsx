import { Suspense } from "react";
import type { Metadata } from "next";

import { MarketDiscover } from "@/features/market/MarketDiscover";
import { marketPageMetadata } from "@/features/market/metadata";

export const metadata: Metadata = marketPageMetadata(
  "Discover courses",
  "Browse free courses from creators across MyTutorOS.",
);

export default function DiscoverRoutePage() {
  return (
    <Suspense fallback={<div aria-busy="true" className="min-h-64" />}>
      <MarketDiscover />
    </Suspense>
  );
}
