import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { GenerativeUILab } from "@/features/generative-ui-lab/GenerativeUILab";
import { labRouteEnabled } from "@/features/generative-ui-lab/lab-access";

export const metadata: Metadata = {
  title: "Generative UI lab",
  robots: { index: false, follow: false },
};

/**
 * The lab never ships to users: in a production build this route is a 404
 * unless the build sets MYTUTOROS_UI_LAB (see lab-access.ts). It is also a
 * design-review surface, so it stays out of the product navigation.
 */
export default function GenerativeUILabRoute() {
  if (!labRouteEnabled()) notFound();
  return <GenerativeUILab />;
}
