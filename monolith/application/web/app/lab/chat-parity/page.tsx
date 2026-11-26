import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AssistantChatShell } from "@/features/chat-next/AssistantChatShell";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Chat parity lab",
  robots: { index: false, follow: false },
};

/**
 * Parity lab for the assistant-ui shell. Gated like the other lab routes and
 * never a product surface: the flag stays `legacy` until a real route opts in.
 *
 * `?outcome=bare` points the shell at the fixture's bare `RUN_FINISHED` mode,
 * the control case for the agent contract gap the bake-off found.
 */
export default async function ChatParityPage({
  searchParams,
}: {
  searchParams: Promise<{ outcome?: string }>;
}) {
  if (process.env.MYTUTOROS_LAB_BAKEOFF !== "1") notFound();
  const { outcome } = await searchParams;
  return (
    <div className="flex h-dvh min-h-0 flex-col bg-canvas text-foreground">
      <AssistantChatShell
        endpoint={outcome === "bare" ? "/lab/agui-fixture?outcome=bare" : "/lab/agui-fixture"}
      />
    </div>
  );
}
