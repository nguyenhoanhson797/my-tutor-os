import { Suspense } from "react";

import { AgentHomePage } from "@/features/learner-home/AgentHomePage";
import { a2uiEnabled } from "@/lib/a2ui";

export default function LearnPage() {
  // The home reads ?prompt= with useSearchParams, which needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <AgentHomePage a2uiEnabled={a2uiEnabled()} />
    </Suspense>
  );
}
