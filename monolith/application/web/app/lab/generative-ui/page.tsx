import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { GenerativeUILab } from "@/features/generative-ui-lab/GenerativeUILab";
import { labRouteEnabled } from "@/features/generative-ui-lab/lab-access";

export const metadata: Metadata = {
  title: "Generative UI lab",
  robots: { index: false, follow: false },
};

/**
 * The lab never ships to users: a production build that does not set
 * MYTUTOROS_UI_LAB compiles a stub instead of the CopilotKit surface (see
 * next.config.js) and the proxy answers 404 for the path (see
 * shouldBlockUiLab). This guard is what makes the page itself render nothing if
 * it is ever reached some other way — `notFound()` here does not set the status,
 * because a prerendered page answers 200. It is also a design-review surface,
 * so it stays out of the product navigation.
 */
export default function GenerativeUILabRoute() {
  if (!labRouteEnabled()) notFound();
  return <GenerativeUILab />;
}
