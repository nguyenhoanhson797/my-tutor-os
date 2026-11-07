import type { Metadata } from "next";

import { MarketCreator } from "@/features/market/MarketCreator";
import { marketPageMetadata } from "@/features/market/metadata";

export const metadata: Metadata = marketPageMetadata(
  "Creator profile",
  "Browse public courses from a MyTutorOS creator.",
);

export default async function CreatorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MarketCreator creatorId={id} />;
}
