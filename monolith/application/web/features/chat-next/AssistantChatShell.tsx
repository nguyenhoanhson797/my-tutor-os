"use client";

import {
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { HttpAgent } from "@ag-ui/client";
import { useAgUiRuntime } from "@assistant-ui/react-ag-ui";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  ParityNavigateCard,
  ParityProposalCard,
  ParityQuizCard,
  ParityRememberedCard,
  type NavigateItem,
} from "./cards";
import { AssistantRuntimeProvider } from "./runtime-provider";

/**
 * The assistant-ui shell against our AG-UI endpoint.
 *
 * Transport is ours: `HttpAgent` posts RunAgentInput to the same-origin
 * endpoint with the session cookie, exactly as the real route will. No Node
 * proxy, no bearer token, no key material in the browser.
 *
 * PR 1 scope: this shell is only reachable from the parity lab. It keeps
 * message state in memory for the session and persists nothing; thread history
 * stays the server's, which is what the real surfaces will do through the store.
 */

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asItems(value: unknown): NavigateItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(entry => {
    const item = asRecord(entry);
    if (typeof item.label !== "string") return [];
    return [
      {
        kind: typeof item.kind === "string" ? item.kind : "lesson",
        id: typeof item.id === "string" ? item.id : item.label,
        label: item.label,
      },
    ];
  });
}

function asStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

/** Path for a navigate card target; the lab only needs the shapes it emits. */
function hrefFor(item: NavigateItem): string {
  if (item.kind === "plan") return "/create/paths";
  if (item.kind === "course") return "/learn/courses";
  return "/learn/today";
}

function ProposalTool({ args, result, addResult }: ToolCallMessagePartProps) {
  const { t } = useTranslation("chat");
  const value = asRecord(args);
  const decision = asRecord(result).decision;
  return (
    <ParityProposalCard
      title={typeof value.title === "string" ? value.title : t("Proposed change")}
      summary={typeof value.summary === "string" ? value.summary : ""}
      decided={decision === "approved" || decision === "denied" ? decision : undefined}
      onApprove={() => addResult({ decision: "approved" })}
      onDeny={() => addResult({ decision: "denied" })}
      labels={{
        title: t("Proposed change"),
        approve: t("Approve"),
        deny: t("Deny"),
        approved: t("Approved"),
        denied: t("Denied"),
      }}
    />
  );
}

function NavigateTool({ args }: ToolCallMessagePartProps) {
  const { t } = useTranslation("chat");
  const router = useRouter();
  const [selected, setSelected] = useState<string>();
  return (
    <ParityNavigateCard
      items={asItems(asRecord(args).items)}
      label={t("Continue")}
      selected={selected}
      onSelect={item => {
        setSelected(`${item.kind}:${item.id}`);
        router.push(hrefFor(item));
      }}
    />
  );
}

function RememberedTool({ args }: ToolCallMessagePartProps) {
  const { t } = useTranslation("chat");
  return <ParityRememberedCard items={asStrings(asRecord(args).items)} label={t("Remembered")} />;
}

function QuizTool({ args, result, addResult }: ToolCallMessagePartProps) {
  const { t } = useTranslation("chat");
  const value = asRecord(args);
  const answer = asRecord(result).answer;
  return (
    <ParityQuizCard
      question={typeof value.question === "string" ? value.question : ""}
      options={asStrings(value.options)}
      answered={typeof answer === "string" ? answer : undefined}
      onAnswer={next => addResult({ answer: next })}
      answeredLabel={t("Answer sent")}
    />
  );
}

/** Tool names on the wire to the components that render them. */
const tools = {
  proposal: ProposalTool,
  navigate: NavigateTool,
  remembered: RememberedTool,
  quiz: QuizTool,
};

function ComposerToolbar({ onPreset }: { onPreset: () => void }) {
  const { t } = useTranslation("chat");
  const isEmpty = useAuiState(state => state.thread.messages.length === 0);
  if (!isEmpty) return null;
  return (
    <button
      type="button"
      onClick={onPreset}
      data-parity-preset="sample-plan"
      className="self-start rounded-control border border-border bg-surface px-3 py-1.5 text-sm text-foreground"
    >
      {t("Try a sample plan")}
    </button>
  );
}

export function AssistantChatShell({ endpoint = "/lab/agui-fixture" }: { endpoint?: string }) {
  const { t } = useTranslation("chat");
  const agent = useMemo(() => new HttpAgent({ url: endpoint, threadId: "parity-thread" }), [endpoint]);
  const runtime = useAgUiRuntime({ agent });

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="flex h-full min-h-0 flex-col bg-canvas text-foreground">
        <ThreadPrimitive.Viewport className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <ThreadPrimitive.Empty>
            <ComposerToolbar
              onPreset={() => {
                runtime.thread.composer.setText("Show me next week's plan");
                runtime.thread.composer.send();
              }}
            />
          </ThreadPrimitive.Empty>
          <ThreadPrimitive.Messages
            components={{
              Message: () => (
                <MessagePrimitive.Root className="my-2 rounded-card border border-border bg-surface-raised p-3">
                  <MessagePrimitive.Parts
                    components={{
                      Text: ({ text }) => (
                        <p className="whitespace-pre-wrap text-sm text-foreground">{text}</p>
                      ),
                      tools: { by_name: tools },
                    }}
                  />
                </MessagePrimitive.Root>
              ),
            }}
          />
        </ThreadPrimitive.Viewport>
        <ComposerPrimitive.Root className="flex shrink-0 items-end gap-2 border-t border-border bg-surface p-3">
          <ComposerPrimitive.Input
            aria-label={t("Chat with your tutor")}
            placeholder={t("Type a message")}
            className="min-h-control flex-1 rounded-control border border-border bg-surface px-3 py-2 text-sm text-foreground"
          />
          <ComposerPrimitive.Send className="rounded-control bg-brand px-3 py-2 text-sm font-strong text-brand-foreground">
            {t("Send")}
          </ComposerPrimitive.Send>
        </ComposerPrimitive.Root>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}
