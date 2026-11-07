import type { Metadata } from "next";

import { DesignGalleryPage } from "@/features/design/GalleryPage";

export const metadata: Metadata = {
  title: "Component gallery",
  robots: { index: false, follow: false },
};

export default function DesignPage() {
  return <DesignGalleryPage />;
}
