import { notFound } from "next/navigation";
import { STUDIO_TABS, type StudioTab } from "@/features/studio/tabs";
import { StudioTabView } from "@/features/studio/tabs/StudioTabView";

export default async function StudioTabPage({
  params,
}: {
  params: Promise<{ courseId: string; tab: string }>;
}) {
  const { tab } = await params;
  const match = STUDIO_TABS.find(item => item.key === tab);
  if (!match) notFound();
  return <StudioTabView tab={match.key as StudioTab} />;
}
