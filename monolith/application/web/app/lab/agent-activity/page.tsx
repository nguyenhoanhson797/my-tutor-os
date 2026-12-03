import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AgentActivityLab } from "@/features/agent-activity-lab/AgentActivityLab";
import { labRouteEnabled } from "@/features/generative-ui-lab/lab-access";

export const metadata: Metadata = {
  title: "Agent activity lab",
  robots: { index: false, follow: false },
};

/**
 * The item 79 drawer's design-review surface, beside `/lab/generative-ui` and
 * under the same rule: no product navigation links here, and a production build
 * that did not set MYTUTOROS_UI_LAB has the proxy 404 `/lab/*` before this page
 * runs. The `notFound()` is the second line of defence, not the status.
 */
export default function AgentActivityLabRoute() {
  if (!labRouteEnabled()) notFound();
  return <AgentActivityLab />;
}
