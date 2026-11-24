import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlatformApiError, openEventStream, platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";
import { useLearnerChat } from "@/features/learner-home/useLearnerChat";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, openEventStream: vi.fn(), platformFetch: vi.fn() };
});

const fetchMock = vi.mocked(platformFetch);
const openMock = vi.mocked(openEventStream);

function streamOf(body: string) {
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

function frame(seq: number, text: string) {
  return `id: ${seq}\nevent: content\ndata: ${JSON.stringify({
    seq,
    type: "content",
    payload: { text },
  })}\n\n`;
}

const CLOSED = 'event: stream_done\ndata: {"next_seq": 2}\n\n';

function createdTask() {
  fetchMock.mockImplementation((async (_path: string, options?: PlatformFetchOptions) => {
    if (options?.method === "POST") return { id: "t1" };
    throw new Error("the stream should have finished the turn");
  }) as unknown as typeof platformFetch);
}

function eventsCalls() {
  return fetchMock.mock.calls.filter(([path]) => String(path).includes("/events"));
}

beforeEach(() => {
  fetchMock.mockReset();
  openMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("useLearnerChat over the task stream", () => {
  it("streams the answer and finishes without polling", async () => {
    openMock.mockResolvedValue(streamOf(frame(1, "hello ") + frame(2, "there") + CLOSED));
    createdTask();
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("hi");
    });

    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.messages.map(message => message.content)).toEqual([
      "hi",
      "hello there",
    ]);
    expect(openMock).toHaveBeenCalledWith(
      "/agent/tasks/t1/stream?after_seq=0",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(eventsCalls()).toHaveLength(0);
  });

  // The failure this pins: the task row commits after the 202, so the stream can
  // 404 for a moment. Falling back to polling there would lose streaming on every
  // first turn, so the hook retries the stream itself.
  it("retries the stream while the new task row is not visible yet", async () => {
    openMock
      .mockRejectedValueOnce(
        new PlatformApiError(404, {
          code: "not_found",
          message: "Not found",
          details: {},
          request_id: "r1",
        }),
      )
      .mockResolvedValueOnce(streamOf(frame(1, "ready") + CLOSED));
    createdTask();
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("hi");
    });

    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.messages.map(message => message.content)).toEqual(["hi", "ready"]);
    expect(openMock).toHaveBeenCalledTimes(2);
    expect(eventsCalls()).toHaveLength(0);
  });

  // The failure this pins: a deployment without the stream route (or a proxy that
  // refuses it) would leave the turn stuck if the hook only knew how to stream.
  it("falls back to cursor polling when the stream is refused", async () => {
    openMock.mockRejectedValue(new Error("404"));
    fetchMock.mockImplementation((async (path: string, options?: PlatformFetchOptions) => {
      if (options?.method === "POST") return { id: "t1" };
      if (path.includes("/events")) {
        return {
          events: [{ seq: 1, type: "content", payload: { text: "polled" } }],
          next_seq: 1,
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
    expect(result.current.messages.map(message => message.content)).toEqual(["hi", "polled"]);
    expect(String(eventsCalls()[0][0])).toContain("after_seq=0");
  });

  // The failure this pins: a stream cut short after one chunk must resume at that
  // seq. Restarting at 0 would replay the chunk; skipping it would lose it.
  it("resumes polling at the last streamed seq when the stream is cut short", async () => {
    openMock.mockResolvedValue(streamOf(frame(1, "one")));
    fetchMock.mockImplementation((async (path: string, options?: PlatformFetchOptions) => {
      if (options?.method === "POST") return { id: "t1" };
      if (path.includes("/events")) {
        return {
          events: [
            { seq: 1, type: "content", payload: { text: "one" } },
            { seq: 2, type: "content", payload: { text: "two" } },
          ],
          next_seq: 2,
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
    expect(result.current.messages.map(message => message.content)).toEqual(["hi", "onetwo"]);
    expect(String(eventsCalls()[0][0])).toContain("after_seq=1");
  });

  it("surfaces an error event that arrives on the stream", async () => {
    openMock.mockResolvedValue(
      streamOf(
        `id: 1\nevent: error\ndata: ${JSON.stringify({
          seq: 1,
          type: "error",
          payload: { code: "provider_unavailable" },
        })}\n\n` + CLOSED,
      ),
    );
    createdTask();
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("hi");
    });

    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.error).toBe("The tutor could not answer. Please retry.");
  });
});
