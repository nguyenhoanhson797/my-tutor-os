import { PathEditor } from "@/features/studio/paths/PathEditor";

export default async function StudioPathEditorPage({
  params,
}: {
  params: Promise<{ pathId: string }>;
}) {
  const { pathId } = await params;
  return <PathEditor pathId={pathId} />;
}
