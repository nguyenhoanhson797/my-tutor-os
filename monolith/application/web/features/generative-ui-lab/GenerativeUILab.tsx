"use client";

/* eslint-disable i18n/no-literal-ui-text -- internal lab page, pilot copy only */

import "@copilotkit/react-core/v2/styles.css";
import { CopilotKitProvider } from "@copilotkit/react-core/v2";
import {
  MarkdownSurfaces,
  useGenerativeUIRuntime,
} from "@copilotkit/react-core/v2/generative-ui";
import { getMarkdownSurfaceSource } from "@copilotkit/core/generative-ui";
import { HttpAgent } from "@ag-ui/client";
import type { ComponentProps } from "react";
import { useLayoutEffect } from "react";

import { A2UI_THEME } from "@/shared/design";
import { MYTUTOROS_A2UI } from "@/shared/a2ui/catalog";

import {
  SAMPLE_CONTENT,
  SAMPLE_LESSON_CONTENT,
  SAMPLE_LESSON_MESSAGE_ID,
  SAMPLE_MESSAGE_ID,
} from "./sample";

type ProviderProps = ComponentProps<typeof CopilotKitProvider>;

/**
 * The provider requires at least one agent or a runtime URL, and this lab has
 * neither by design: no route, no model, no key. `agents__unsafe_dev_only` is
 * the provider's own local-agent slot: it is not the licensed
 * `selfManagedAgents` registry (so no licence warning), and without a
 * `runtimeUrl` the provider never probes `/info` or opens a socket.
 *
 * The agent is a plain `HttpAgent` aimed at a closed loopback port. Nothing
 * resolves it: the page mounts no chat and only ingests fixed messages, so it
 * never runs, and if a future edit did start a run it would fail against the
 * closed port instead of reaching a model.
 */
const LAB_AGENTS = {
  lab: new HttpAgent({ url: "http://127.0.0.1:1/lab-never-runs" }),
} as unknown as NonNullable<ProviderProps["agents__unsafe_dev_only"]>;

const LAB_THREAD_ID = "lab-generative-ui";

function FixedSurface({ content, messageId }: { content: string; messageId: string }) {
  return <MarkdownSurfaces content={content} messageId={messageId} />;
}

/**
 * Renders the two fixed sample replies through the same markdown surface path
 * a real assistant turn takes: the fence is parsed, each operation is validated
 * against `mytutoros/ui@1`, and the surface renders with the product theme.
 *
 * The sync is the piece the chat runtime would normally do per message. Doing
 * it here is what keeps the page free of an agent, a route and a model call.
 */
function SampleSurfaces() {
  const runtime = useGenerativeUIRuntime();

  useLayoutEffect(() => {
    if (!runtime) return;
    const threadId = runtime.manager.getActiveThread() ?? LAB_THREAD_ID;
    runtime.manager.setActiveThread(threadId);
    getMarkdownSurfaceSource(runtime).sync(
      threadId,
      "lab",
      [
        { id: SAMPLE_MESSAGE_ID, role: "assistant", content: SAMPLE_CONTENT },
        {
          id: SAMPLE_LESSON_MESSAGE_ID,
          role: "assistant",
          content: SAMPLE_LESSON_CONTENT,
        },
      ],
      { running: false },
    );
  }, [runtime]);

  if (!runtime) return null;

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="lab-chat-heading">
        <h2
          id="lab-chat-heading"
          className="mb-2 text-size-sm font-strong text-foreground"
        >
          In a chat message
        </h2>
        <div className="max-w-content rounded-panel border border-border bg-surface p-4">
          <p className="mb-2 text-size-2xs font-label uppercase tracking-wide text-muted-foreground">
            Tutor · fixed sample
          </p>
          <FixedSurface content={SAMPLE_CONTENT} messageId={SAMPLE_MESSAGE_ID} />
        </div>
      </section>

      <section aria-labelledby="lab-lesson-heading">
        <h2
          id="lab-lesson-heading"
          className="mb-2 text-size-sm font-strong text-foreground"
        >
          In a lesson block
        </h2>
        <article className="rounded-card border border-border bg-card p-panel">
          <p className="mb-2 text-size-2xs font-label uppercase tracking-wide text-muted-foreground">
            Progress block
          </p>
          <FixedSurface
            content={SAMPLE_LESSON_CONTENT}
            messageId={SAMPLE_LESSON_MESSAGE_ID}
          />
        </article>
      </section>
    </div>
  );
}

/**
 * Isolated spike for A2UI 1.0 generative UI with the `mytutoros/ui@1` catalog.
 * It is a UI library experiment only: the page renders two fixed replies (a
 * chat message and a lesson block), the app keeps its own model path and
 * backend, and no learner surface uses this.
 */
export function GenerativeUILab() {
  return (
    <div className="min-h-dvh bg-canvas text-foreground">
      <header className="border-b border-border bg-surface px-4 py-3">
        <h1 className="text-lg font-heading text-foreground">Generative UI lab</h1>
        <p className="max-w-content text-size-sm text-muted-foreground">
          A2UI 1.0 drawn with the MyTutorOS catalog and this app&apos;s tokens.
          Two fixed samples, no agent, no server route and no model call. Draft
          spike, not part of the learner experience.
        </p>
      </header>
      <main className="mx-auto flex w-full max-w-content flex-col gap-4 px-4 py-6">
        <CopilotKitProvider
          generativeUI={{
            ui: MYTUTOROS_A2UI,
            transport: "markdown",
            theme: A2UI_THEME,
          }}
          agents__unsafe_dev_only={LAB_AGENTS}
          enableInspector={false}
        >
          <SampleSurfaces />
        </CopilotKitProvider>
        <p className="text-size-xs text-muted-foreground">
          The catalog exported for the agent lives in{" "}
          <code>docs/contracts/a2ui-standard-catalog.json</code> (regenerate with{" "}
          <code>npm run a2ui:catalog</code>). A real chat turn would arrive from
          the agent backend&apos;s AG-UI endpoint; this page does not call it.
        </p>
      </main>
    </div>
  );
}
