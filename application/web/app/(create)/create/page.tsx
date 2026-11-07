import { StudioList } from "@/features/studio/StudioList";

// "Create with AI" stays behind the agent availability probe (T4.4).
export default function StudioPage() {
  return <StudioList agentAvailable={false} />;
}
