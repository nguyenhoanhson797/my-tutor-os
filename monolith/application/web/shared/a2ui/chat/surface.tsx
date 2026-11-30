"use client";

import "@copilotkit/react-core/v2/styles.css";

import { HttpAgent } from "@ag-ui/client";
import { CopilotKitProvider } from "@copilotkit/react-core/v2";
import {
  MarkdownSurfaces,
  useGenerativeUIRuntime,
} from "@copilotkit/react-core/v2/generative-ui";
import { getMarkdownSurfaceSource } from "@copilotkit/core/generative-ui";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";

import { MYTUTOROS_A2UI } from "@/shared/a2ui/catalog";
import { A2UI_THEME } from "@/shared/design";
import { cn } from "@/shared/ui";

import {
  chatFenceMessageId,
  collectChatFences,
  splitChatFences,
  type ChatSurfaceMessage,
} from "./fences";

type ProviderProps = ComponentProps<typeof CopilotKitProvider>;

/**
 * The chat has no CopilotKit agent of its own: the product keeps its own
 * transport, and this provider exists only so the markdown surface runtime has
 * a manager. The closed loopback port is the lab's rule — if a future edit ever
 * ran a turn from here it would fail at once instead of reaching a model.
 * Without `runtimeUrl` the provider never probes `/info` and opens no socket.
 */
const CHAT_AGENTS = {
  "a2ui-chat": new HttpAgent({ url: "http://127.0.0.1:1/a2ui-chat-never-runs" }),
} as unknown as NonNullable<ProviderProps["agents__unsafe_dev_only"]>;

const CHAT_AGENT_ID = "a2ui-chat";
const CHAT_THREAD_ID = "a2ui-chat";
const CATALOG_NAMES = new Set<string>(MYTUTOROS_A2UI.components.keys());

function isCatalogName(name: string): boolean {
  return CATALOG_NAMES.has(name);
}

/** The resolved colour mode, from the `<html data-mode>` the theme runtime writes. */
function useDocumentMode(): "light" | "dark" {
  const read = () =>
    typeof document !== "undefined" && document.documentElement.dataset.mode === "dark"
      ? "dark"
      : "light";
  const [mode, setMode] = useState<"light" | "dark">(read);

  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setMode(read()));
    observer.observe(root, { attributes: true, attributeFilter: ["data-mode"] });
    return () => observer.disconnect();
  }, []);

  return mode;
}

/**
 * One surface manager per chat surface boundary. The replies' fences are synced
 * together, because the library deletes a surface whose messages no longer
 * write it: syncing each fence on its own would delete the previous one.
 */
function FenceSync({
  messages,
  children,
}: {
  messages: readonly ChatSurfaceMessage[];
  children: ReactNode;
}) {
  const runtime = useGenerativeUIRuntime();
  const key = messages.map(message => `${message.id}\u0000${message.content}`).join("\u0001");
  // `key` carries every id and byte of content the sync reads; the messages
  // array changes identity on each parent render and must not re-sync on that.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- key is the content
  const fences = useMemo(() => collectChatFences(messages, isCatalogName), [key]);

  useLayoutEffect(() => {
    if (!runtime) return;
    const threadId = runtime.manager.getActiveThread() ?? CHAT_THREAD_ID;
    runtime.manager.setActiveThread(threadId);
    getMarkdownSurfaceSource(runtime).sync(
      threadId,
      CHAT_AGENT_ID,
      fences.map(fence => ({
        id: fence.id,
        role: "assistant" as const,
        content: fence.content,
      })),
      { running: false },
    );
  }, [runtime, fences]);

  return <>{children}</>;
}

/**
 * The markdown surface runtime for a chat thread. Loaded only when
 * `MYTUTOROS_A2UI` is on (see `./boundary`): the CopilotKit stylesheet and
 * components are not part of a route that never renders a surface.
 *
 * The library flips its own palette under a `.dark` ancestor, which this app
 * does not use (`data-mode` instead), so the boundary adds that class only in
 * dark mode; the product tokens (`A2UI_THEME`) carry the rest in both modes.
 * `contents` keeps the wrapper out of the bubble's layout.
 */
export default function A2UIChatProvider({
  messages,
  children,
}: {
  messages: readonly ChatSurfaceMessage[];
  children: ReactNode;
}) {
  const mode = useDocumentMode();
  return (
    <CopilotKitProvider
      generativeUI={{ ui: MYTUTOROS_A2UI, transport: "markdown", theme: A2UI_THEME }}
      agents__unsafe_dev_only={CHAT_AGENTS}
      enableInspector={false}
    >
      <div className={cn("contents", mode === "dark" && "dark")} data-a2ui-chat="">
        <FenceSync messages={messages}>{children}</FenceSync>
      </div>
    </CopilotKitProvider>
  );
}

/**
 * One chat reply with its a2ui fences drawn as surfaces.
 *
 * Prose stays the exact text the reply carries (the bubble keeps its
 * `whitespace-pre-wrap`), so a reply with no fence renders byte-for-byte what
 * the chat shows with the flag off. A fence whose names are all in the catalog
 * is drawn by the library with our overrides; any other fence draws its code
 * block, never a control and never a blank gap.
 */
export function A2UIMessageText({
  content,
  messageId,
}: {
  content: string;
  messageId: string;
}) {
  const { t } = useTranslation();
  const segments = useMemo(
    () => splitChatFences(content, isCatalogName).filter(segment => segment.kind !== "text" || segment.text.trim() !== ""),
    [content],
  );

  if (!segments.some(segment => segment.kind === "a2ui")) return <>{content}</>;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {segments.map((segment, position) =>
        segment.kind === "text" ? (
          <span key={`text-${position}`} className="whitespace-pre-wrap break-words">
            {segment.text}
          </span>
        ) : segment.renderable ? (
          <div key={`fence-${position}`} className="min-w-0">
            <MarkdownSurfaces
              content={segment.raw}
              messageId={chatFenceMessageId(messageId, segment.index)}
            />
          </div>
        ) : (
          <figure
            key={`fence-${position}`}
            className="min-w-0 overflow-hidden rounded-control border border-border bg-muted"
          >
            <figcaption className="border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
              {t("Generated surface could not be drawn")}
            </figcaption>
            <pre
              className="overflow-x-auto px-3 py-2 text-xs text-foreground"
              tabIndex={0}
            >
              <code>{segment.raw}</code>
            </pre>
          </figure>
        ),
      )}
    </div>
  );
}
