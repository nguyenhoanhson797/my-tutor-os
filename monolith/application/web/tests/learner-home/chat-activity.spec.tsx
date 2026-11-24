import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openEventStream, platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";
import { useLearnerChat } from "@/features/learner-home/useLearnerChat";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, openEventStream: vi.fn(), platformFetch: vi.fn() };
});

const fetchMock = vi.mocked(platformFetch);
const openMock = vi.mocked(openEventStream);

/** One turn's log, in order: reasoning, a tool pair, then a streamed answer. */
const TURN = [
  { seq: 1, type: "thinking", payload: { text: "Let me check the lesson." } },
  {
    seq: 2,
    type: "tool_call",
    payload: {
      call_id: "c1",
      name: "lesson.read",
      label: "Reading lesson 'Variables'",
      kind: "read",
      args: "lesson_id=l1",
    },
  },
  {
    seq: 3,
    type: "tool_result",
    payload: { call_id: "c1", name: "lesson.read", ok: true, summary: "12 blocks", duration_ms: 820 },
  },
  { seq: 4, type: "content_delta", payload: { text: "Hel" } },
  { seq: 5, type: "content_delta", payload: { text: "lo" } },
  { seq: 6, type: "content", payload: { text: "Hello" } },
];

const EXPECTED_TIMELINE = [
  { type: "thinking", key: "thinking:1", text: "Let me check the lesson." },
  {
    type: "tool",
    key: "c1",
    callId: "c1",
    name: "lesson.read",
    label: "Reading lesson 'Variables'",
    kind: "read",
    args: "lesson_id=l1",
    status: "ok",
    summary: "12 blocks",
    durationMs: 820,
  },
];

function streamOf(events: { seq: number; type: string; payload: unknown }[]) {
  const body =
    events
      .map(
        event =>
          `id: ${event.seq}\nevent: message\ndata: ${JSON.stringify(event)}\n\n`,
      )
      .join("") + 'event: stream_done\ndata: {"next_seq": 6}\n\n';
  const encoded = new TextEncoder().encode(body);
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoded);
        controller.close();
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );
}

function createdTask() {
  fetchMock.mockImplementation((async (_path: string, options?: PlatformFetchOptions) => {
    if (options?.method === "POST") return { id: "t1" };
    throw new Error("the stream should have finished the turn");
  }) as unknown as typeof platformFetch);
}

beforeEach(() => {
  fetchMock.mockReset();
  openMock.mockReset();
});

afterEach(cleanup);

describe("useLearnerChat activity timeline", () => {
  it("streams thinking, a tool pair and the answer onto one assistant message", async () => {
    openMock.mockResolvedValue(streamOf(TURN));
    createdTask();
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("hi");
    });
    await waitFor(() => expect(result.current.busy).toBe(false));

    const answer = result.current.messages[1]!;
    expect(answer.timeline).toEqual(EXPECTED_TIMELINE);
    // The final `content` is the whole answer, not one more append after the deltas.
    expect(answer.content).toBe("Hello");
    expect(result.current.messages.map(message => message.content)).toEqual(["hi", "Hello"]);
  });

  // The same log read through the cursor poll must build the same timeline:
  // a replay is not a second, different renderer.
  it("builds the same timeline when the stream falls back to polling", async () => {
    openMock.mockRejectedValue(new Error("no stream route"));
    fetchMock.mockImplementation((async (path: string, options?: PlatformFetchOptions) => {
      if (options?.method === "POST") return { id: "t1" };
      if (path.includes("/events")) return { events: TURN, next_seq: 6, done: true };
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("hi");
    });
    await waitFor(() => expect(result.current.busy).toBe(false));

    expect(result.current.messages[1]!.timeline).toEqual(EXPECTED_TIMELINE);
    expect(result.current.messages[1]!.content).toBe("Hello");
  });

  // An older backend sends bare calls and plain content chunks.
  it("still renders an old backend's bare tool call and content chunks", async () => {
    fetchMock.mockImplementation((async (path: string, options?: PlatformFetchOptions) => {
      if (options?.method === "POST") return { id: "t1" };
      if (path.includes("/events")) {
        return {
          events: [
            { seq: 1, type: "tool_call", payload: { name: "lesson.read" } },
            { seq: 2, type: "content", payload: { text: "An " } },
            { seq: 3, type: "content", payload: { text: "answer" } },
          ],
          next_seq: 3,
          done: true,
        };
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("hi");
    });
    await waitFor(() => expect(result.current.busy).toBe(false));

    expect(result.current.messages[1]!.timeline).toEqual([
      expect.objectContaining({
        type: "tool",
        name: "lesson.read",
        label: "lesson.read",
        kind: "other",
        status: "running",
      }),
    ]);
    expect(result.current.messages[1]!.content).toBe("An answer");
  });

  it("does not repeat a replayed activity row", async () => {
    openMock.mockRejectedValue(new Error("no stream route"));
    let polls = 0;
    fetchMock.mockImplementation((async (path: string, options?: PlatformFetchOptions) => {
      if (options?.method === "POST") return { id: "t1" };
      if (path.includes("/events")) {
        polls += 1;
        // The second poll replays the same page before the task is done.
        return { events: TURN, next_seq: 6, done: polls >= 2 };
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("hi");
    });
    await waitFor(() => expect(result.current.busy).toBe(false));

    expect(result.current.messages[1]!.timeline).toEqual(EXPECTED_TIMELINE);
    expect(result.current.messages[1]!.content).toBe("Hello");
    expect(polls).toBe(2);
  });
});
