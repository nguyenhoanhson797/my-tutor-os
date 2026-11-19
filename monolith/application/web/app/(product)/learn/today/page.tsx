import { Suspense } from "react";

import { AgentHomePage } from "@/features/learner-home/AgentHomePage";

export default function LearnPage() {
  // The home reads ?prompt= with useSearchParams, which needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <AgentHomePage />
    </Suspense>
  );
}
