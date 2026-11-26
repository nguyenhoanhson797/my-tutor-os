import { NextResponse } from "next/server";

/**
 * AG-UI fixture for the chat UI bake-off (item 75).
 *
 * It lives under `/lab` and not under `/api` on purpose: the product's `/api/*`
 * path is a rewrite to the backend, and the bake-off must not add a Node proxy
 * in front of the agent. The browser calls this URL directly, exactly the way
 * it will call tutor-ai-agent's AG-UI endpoint in production, so the session
 * cookie and CSRF rules are the same end to end.
 *
 * It emits standard AG-UI events only. Gated by `MYTUTOROS_LAB_BAKEOFF=1` and
 * 404s otherwise.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ENABLED = process.env.MYTUTOROS_LAB_BAKEOFF === "1";
const encoder = new TextEncoder();
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

interface AgentMessage {
  id?: string;
  role?: string;
  content?: unknown;
  toolCallId?: string;
  toolCalls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map(part => {
        const value = part as { text?: unknown } | null;
        return typeof value?.text === "string" ? value.text : "";
      })
      .join("");
  }
  if (content && typeof content === "object") return JSON.stringify(content);
  return "";
}

function toolResult(messages: AgentMessage[], prefix: string): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === "tool" && typeof message.toolCallId === "string") {
      if (message.toolCallId.startsWith(prefix)) return textOf(message.content);
    }
  }
  return null;
}

function streamEvents(events: Array<Record<string, unknown>>): ReadableStream<Uint8Array> {
  return new ReadableStream({
    async start(controller) {
      for (const event of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        await sleep(40);
      }
      controller.close();
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  if (!ENABLED) return new NextResponse(null, { status: 404 });

  // `?outcome=bare` replays the agent shape we had before the parity run: a
  // plain RUN_FINISHED after a HITL tool call. No UI can resume that run,
  // because nothing tells it the call is still pending. The parity harness
  // uses it as the control case for the agent contract gap.
  const bareOutcome = new URL(request.url).searchParams.get("outcome") === "bare";

  const input = (await request.json().catch(() => ({}))) as {
    threadId?: string;
    runId?: string;
    messages?: AgentMessage[];
  };
  const threadId = input.threadId ?? "lab-thread";
  const runId = input.runId ?? "lab-run";
  const messages = Array.isArray(input.messages) ? input.messages : [];

  const proposalResult = toolResult(messages, "proposal-");
  const quizResult = toolResult(messages, "quiz-");
  /** HITL calls this run leaves open, so the UI can answer them. */
  const pendingToolCallIds: string[] = [];
  // A resumed run must not reuse the interrupted run's assistant message id,
  // or the client merges the two turns and the new cards never render.
  const assistantId = `assistant-${runId}`;

  const base = { threadId, runId };
  const events: Array<Record<string, unknown>> = [{ type: "RUN_STARTED", ...base }];

  const text = (messageId: string, chunks: string[]) => {
    events.push({ type: "TEXT_MESSAGE_START", ...base, messageId, role: "assistant" });
    for (const delta of chunks) {
      events.push({ type: "TEXT_MESSAGE_CONTENT", ...base, messageId, delta });
    }
    events.push({ type: "TEXT_MESSAGE_END", ...base, messageId });
  };

  const serverTool = (toolCallId: string, name: string, args: Record<string, unknown>) => {
    events.push({
      type: "TOOL_CALL_START",
      ...base,
      toolCallId,
      toolCallName: name,
      parentMessageId: assistantId,
    });
    events.push({ type: "TOOL_CALL_ARGS", ...base, toolCallId, delta: JSON.stringify(args) });
    events.push({ type: "TOOL_CALL_END", ...base, toolCallId });
    events.push({
      type: "TOOL_CALL_RESULT",
      ...base,
      messageId: `${toolCallId}-result`,
      toolCallId,
      role: "tool",
      content: "ok",
    });
  };

  const hitlTool = (toolCallId: string, name: string, args: Record<string, unknown>) => {
    events.push({
      type: "TOOL_CALL_START",
      ...base,
      toolCallId,
      toolCallName: name,
      parentMessageId: assistantId,
    });
    events.push({ type: "TOOL_CALL_ARGS", ...base, toolCallId, delta: JSON.stringify(args) });
    events.push({ type: "TOOL_CALL_END", ...base, toolCallId });
  };

  if (quizResult !== null) {
    text(assistantId, [
      "Saved. ",
      `Your answer: ${quizResult || "(empty)"}. `,
      "I will use it to adjust the next session.",
    ]);
  } else if (proposalResult !== null) {
    const denied = /denied|reject/i.test(proposalResult);
    if (denied) {
      text(assistantId, ["Understood - I left your plan unchanged."]);
    } else {
      text(assistantId, ["Approved. I updated the plan and saved what I learned."]);
      serverTool("navigate-1", "navigate", {
        items: [
          { kind: "lesson", id: "lesson-2", label: "Week 2: Practice" },
          { kind: "plan", id: "plan-1", label: "Open the plan" },
        ],
      });
      serverTool("remembered-1", "remembered", {
        items: ["Prefers practice before reading", "Studies in 25-minute blocks"],
      });
      hitlTool("quiz-1", "quiz", {
        question: "Which block comes first now?",
        options: ["Practice", "Reading"],
      });
      pendingToolCallIds.push("quiz-1");
    }
  } else {
    text(assistantId, [
      "Here is this week's plan. ",
      "I moved practice ahead of the reading and kept the same total time.",
    ]);
    hitlTool("proposal-1", "proposal", {
      id: "proposal-1",
      title: "Reorder Week 2",
      summary: "Move the practice block before the reading block.",
    });
    pendingToolCallIds.push("proposal-1");
  }

  events.push({
    type: "RUN_FINISHED",
    ...base,
    ...(bareOutcome
      ? {}
      : {
          outcome:
            pendingToolCallIds.length > 0
              ? { type: "success", pendingToolCallIds }
              : { type: "success" },
        }),
  });

  return new Response(streamEvents(events), {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
