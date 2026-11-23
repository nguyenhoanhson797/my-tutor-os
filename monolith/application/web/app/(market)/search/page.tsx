import { Suspense } from "react";
import type { Metadata } from "next";

import { MarketSearch } from "@/features/market/MarketSearch";
import { marketPageMetadata } from "@/features/market/metadata";

export const metadata: Metadata = marketPageMetadata(
  "Search courses",
  "Search free courses from creators across MyTutorOS.",
);

export default function SearchPage() {
  return (
    <Suspense fallback={<div aria-busy="true" className="min-h-64" />}>
      <MarketSearch />
    </Suspense>
  );
}
