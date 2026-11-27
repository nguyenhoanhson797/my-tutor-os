"use client";

/* eslint-disable i18n/no-literal-ui-text -- internal lab page, pilot copy only */

import "@copilotkit/react-core/v2/styles.css";
import { CopilotKitProvider } from "@copilotkit/react-core/v2";
import {
  MarkdownSurfaces,
  standardUI,
  useGenerativeUIRuntime,
} from "@copilotkit/react-core/v2/generative-ui";
import { getMarkdownSurfaceSource } from "@copilotkit/core/generative-ui";
import type { ComponentProps } from "react";
import { useLayoutEffect } from "react";

import { A2UI_LAB_THEME } from "./theme";
import {
  SAMPLE_CONTENT,
  SAMPLE_LESSON_CONTENT,
  SAMPLE_LESSON_MESSAGE_ID,
  SAMPLE_MESSAGE_ID,
} from "./sample";

type ProviderProps = ComponentProps<typeof CopilotKitProvider>;

/**
 * The provider needs at least one agent or a runtime URL, and this lab has
 * neither by design: no route, no model, no key. `agents__unsafe_dev_only` is
 * the provider's own local-agent slot: it is not the licensed
 * `selfManagedAgents` registry (so no licence warning), and without a
 * `runtimeUrl` the provider never probes `/info` or opens a socket. Nothing
 * ever resolves the stub, because the page renders fixed messages and mounts
 * no chat.
 */
const LAB_AGENTS = { lab: {} } as unknown as NonNullable<
  ProviderProps["agents__unsafe_dev_only"]
>;

const LAB_THREAD_ID = "lab-generative-ui";

function FixedSurface({ content, messageId }: { content: string; messageId: string }) {
  return <MarkdownSurfaces content={content} messageId={messageId} />;
}

/**
 * Renders the two fixed sample replies through the same markdown surface path
 * a real assistant turn takes: the fence is parsed, each operation is validated
 * against the standard catalog, and the surface renders with the lab theme.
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
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-size-2xs font-strong text-brand-soft-foreground"
          >
            AI
          </span>
          <div className="min-w-0 max-w-content rounded-panel border border-border bg-surface p-4">
            <p className="mb-1 text-size-2xs font-label uppercase tracking-wide text-muted-foreground">
              Tutor
            </p>
            <p className="mb-3 text-size-sm text-foreground">
              Here is your week at a glance. Three of nine lessons are done and
              practice is up on last week.
            </p>
            <FixedSurface content={SAMPLE_CONTENT} messageId={SAMPLE_MESSAGE_ID} />
          </div>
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
          <p className="text-size-2xs font-label uppercase tracking-wide text-muted-foreground">
            Progress block
          </p>
          <h3 className="mt-1 text-lg font-strong text-foreground">Your week</h3>
          <p className="mb-3 text-size-sm text-muted-foreground">
            A lesson block can carry the same surface: the dashboard is one A2UI
            message, so the block renderer draws it with the same catalog and
            theme.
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
 * Isolated spike for A2UI 1.0 generative UI with CopilotKit's standard
 * catalog. It is a UI library experiment only: the page renders two fixed
 * replies (a chat message and a lesson block), the app keeps its own model path
 * and backend, and no learner surface uses this.
 */
export function GenerativeUILab() {
  return (
    <div className="min-h-dvh bg-canvas text-foreground">
      <header className="border-b border-border bg-surface px-4 py-3">
        <h1 className="text-lg font-heading text-foreground">Generative UI lab</h1>
        <p className="max-w-content text-size-sm text-muted-foreground">
          A2UI 1.0 drawn with CopilotKit&apos;s standard catalog and this
          app&apos;s tokens. Two fixed samples, no agent, no server route and no
          model call. Draft spike, not part of the learner experience.
        </p>
      </header>
      <main className="mx-auto flex w-full max-w-content flex-col gap-4 px-4 py-6">
        <CopilotKitProvider
          generativeUI={{
            ui: standardUI,
            transport: "markdown",
            theme: A2UI_LAB_THEME,
          }}
          agents__unsafe_dev_only={LAB_AGENTS}
        >
          <SampleSurfaces />
        </CopilotKitProvider>
        <p className="text-size-xs text-muted-foreground">
          The catalog exported for the agent lives in{" "}
          <code>docs/contracts/a2ui-standard-catalog.json</code> (regenerate with{" "}
          <code>npm run a2ui:catalog</code>). A real chat turn would arrive from
          tutor-ai-agent&apos;s AG-UI endpoint; this page does not call it.
        </p>
      </main>
    </div>
  );
}
