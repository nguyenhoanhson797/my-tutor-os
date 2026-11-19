import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";
import { useLearnerChat } from "@/features/learner-home/useLearnerChat";
import type { ChatContext, ChatMessage } from "@/features/learner-home/useLearnerChat";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, platformFetch: vi.fn() };
});

const fetchMock = vi.mocked(platformFetch);

/** A response the test releases by hand, to hold a turn in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

function requestedEvents() {
  return fetchMock.mock.calls.some(([path]) => String(path).includes("/events"));
}

/** The transport answers one turn: POST creates task `taskId`, its event log holds the reply. */
function answerWith(text: string, taskId = "t1") {
  fetchMock.mockImplementation((async (path: string, options?: PlatformFetchOptions) => {
    if (options?.method === "POST") return { id: taskId };
    if (path.includes("/events")) {
      return {
        events: [{ seq: 1, type: "content", payload: { text } }],
        next_seq: 1,
        done: true,
      };
    }
    throw new Error(`unexpected request ${path}`);
  }) as unknown as typeof platformFetch);
}

beforeEach(() => {
  fetchMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("useLearnerChat", () => {
  it("posts a home chat turn with the thread id", async () => {
    answerWith("hello back");
    const { result } = renderHook(() =>
      useLearnerChat({ taskType: "home_chat", conversationId: "c1" }),
    );

    await act(async () => {
      await result.current.send("hi");
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/agent/tasks",
      expect.objectContaining({
        method: "POST",
        body: { task_type: "home_chat", inputs: { message: "hi", conversation_id: "c1" } },
      }),
    );
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.messages.map(message => message.content)).toEqual([
      "hi",
      "hello back",
    ]);
  });

  // The failure this pins: a task that ends with an error event finished
  // silently, so a rejected answer looked like a turn that simply produced none.
  it("surfaces a task error event instead of finishing silently", async () => {
    fetchMock.mockImplementation((async (path: string, options?: PlatformFetchOptions) => {
      if (options?.method === "POST") return { id: "t1" };
      if (path.includes("/events")) {
        return {
          events: [{ seq: 1, type: "error", payload: { code: "validation_error" } }],
          next_seq: 1,
          done: true,
        };
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
    const { result } = renderHook(() =>
      useLearnerChat({ taskType: "home_chat", conversationId: "c1" }),
    );

    await act(async () => {
      await result.current.send("hi");
    });

    expect(result.current.error).toBe("The tutor could not answer. Please retry.");
    expect(result.current.busy).toBe(false);
    expect(result.current.messages.map(message => message.content)).toEqual(["hi"]);
  });

  // The failure this pins: a replayed event cursor appended the same answer
  // twice, so the bubble showed the reply duplicated.
  it("does not append a repeated event sequence twice", async () => {
    let polls = 0;
    fetchMock.mockImplementation((async (path: string, options?: PlatformFetchOptions) => {
      if (options?.method === "POST") return { id: "t1" };
      if (path.includes("/events")) {
        polls += 1;
        return {
          events: [{ seq: 1, type: "content", payload: { text: "hello" } }],
          next_seq: 1,
          done: polls >= 2,
        };
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
    const { result } = renderHook(() =>
      useLearnerChat({ taskType: "home_chat", conversationId: "c1" }),
    );

    await act(async () => {
      await result.current.send("hi");
    });
    // The second poll replays seq 1; it must not append "hello" again.
    await waitFor(() => expect(result.current.busy).toBe(false));

    expect(result.current.messages.map(message => message.content)).toEqual(["hi", "hello"]);
  });

  it("keeps the lesson tutor body unchanged when no thread is set", async () => {
    answerWith("sure");
    const { result } = renderHook(() => useLearnerChat({ lessonId: "l1" }));

    await act(async () => {
      await result.current.send("explain");
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/agent/tasks",
      expect.objectContaining({
        body: { task_type: "learner_chat", inputs: { message: "explain", lesson_id: "l1" } },
      }),
    );
  });

  it("replaces the messages with the new thread when the conversation changes", async () => {
    answerWith("first reply");
    const restored: ChatMessage[] = [{ key: "c2:0", role: "user", content: "earlier question" }];
    const { result, rerender } = renderHook(
      ({ context }: { context: ChatContext }) => useLearnerChat(context),
      { initialProps: { context: { taskType: "home_chat", conversationId: "c1" } as ChatContext } },
    );

    await act(async () => {
      await result.current.send("hi");
    });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.messages).toHaveLength(2);

    rerender({
      context: { taskType: "home_chat", conversationId: "c2", initialMessages: restored },
    });

    expect(result.current.messages).toEqual(restored);
  });

  it("drops a reply that lands after the learner moved to another thread", async () => {
    const events = deferred<{ events: unknown[]; next_seq: number; done: boolean }>();
    fetchMock.mockImplementation((async (path: string, options?: PlatformFetchOptions) => {
      if (options?.method === "POST") return { id: "t1" };
      if (path.includes("/events")) return events.promise;
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
    const restored: ChatMessage[] = [{ key: "c2:0", role: "user", content: "earlier question" }];
    const { result, rerender } = renderHook(
      ({ context }: { context: ChatContext }) => useLearnerChat(context),
      { initialProps: { context: { taskType: "home_chat", conversationId: "c1" } as ChatContext } },
    );

    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.send("hi");
    });
    await waitFor(() => expect(requestedEvents()).toBe(true));

    rerender({
      context: { taskType: "home_chat", conversationId: "c2", initialMessages: restored },
    });

    expect(result.current.messages).toEqual(restored);
    expect(result.current.busy).toBe(false);
    expect(result.current.error).toBe("");

    await act(async () => {
      events.resolve({
        events: [{ seq: 1, type: "content", payload: { text: "first reply" } }],
        next_seq: 1,
        done: true,
      });
      await pending;
    });

    expect(result.current.messages).toEqual(restored);
    expect(result.current.busy).toBe(false);
    expect(result.current.error).toBe("");
  });

  it("drops a turn whose task is created after the learner moved to another thread", async () => {
    const created = deferred<{ id: string }>();
    fetchMock.mockImplementation((async (path: string, options?: PlatformFetchOptions) => {
      if (options?.method === "POST") return created.promise;
      if (path.includes("/events")) {
        return {
          events: [{ seq: 1, type: "content", payload: { text: "first reply" } }],
          next_seq: 1,
          done: true,
        };
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
    const restored: ChatMessage[] = [{ key: "c2:0", role: "user", content: "earlier question" }];
    const { result, rerender } = renderHook(
      ({ context }: { context: ChatContext }) => useLearnerChat(context),
      { initialProps: { context: { taskType: "home_chat", conversationId: "c1" } as ChatContext } },
    );

    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.send("hi");
    });
    expect(result.current.busy).toBe(true);

    rerender({
      context: { taskType: "home_chat", conversationId: "c2", initialMessages: restored },
    });

    expect(result.current.messages).toEqual(restored);
    expect(result.current.busy).toBe(false);

    await act(async () => {
      created.resolve({ id: "t1" });
      await pending;
    });

    expect(result.current.messages).toEqual(restored);
    expect(result.current.busy).toBe(false);
    expect(result.current.error).toBe("");
  });

  it("drops a turn that is still in flight when the chat is reset", async () => {
    const created = deferred<{ id: string }>();
    fetchMock.mockImplementation((async (path: string, options?: PlatformFetchOptions) => {
      if (options?.method === "POST") return created.promise;
      if (path.includes("/events")) {
        return {
          events: [{ seq: 1, type: "content", payload: { text: "late reply" } }],
          next_seq: 1,
          done: true,
        };
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
    const { result } = renderHook(() => useLearnerChat({}));

    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.send("hi");
    });
    act(() => {
      result.current.reset();
    });
    expect(result.current.messages).toEqual([]);

    await act(async () => {
      created.resolve({ id: "t1" });
      await pending;
    });

    expect(result.current.messages).toEqual([]);
    expect(result.current.busy).toBe(false);
    expect(requestedEvents()).toBe(false);
  });

  it("clears the previous thread's error when the learner switches threads", async () => {
    fetchMock.mockImplementation((async () => {
      throw new PlatformApiError(500, {
        code: "service_unavailable",
        message: "Busy",
        details: {},
        request_id: "r2",
      });
    }) as unknown as typeof platformFetch);
    const { result, rerender } = renderHook(
      ({ context }: { context: ChatContext }) => useLearnerChat(context),
      { initialProps: { context: { taskType: "home_chat", conversationId: "c1" } as ChatContext } },
    );

    await act(async () => {
      await result.current.send("hi");
    });
    expect(result.current.error).toBe("The tutor could not answer. Please retry.");

    rerender({
      context: { taskType: "home_chat", conversationId: "c2", initialMessages: [] },
    });

    expect(result.current.error).toBe("");
  });

  it("keeps the thread and reports the limit when the tutor returns 429", async () => {
    let posts = 0;
    fetchMock.mockImplementation((async (path: string, options?: PlatformFetchOptions) => {
      if (options?.method === "POST") {
        posts += 1;
        if (posts === 1) {
          throw new PlatformApiError(429, {
            code: "rate_limited",
            message: "Too many requests",
            details: {},
            request_id: "r1",
          });
        }
        return { id: "t2" };
      }
      return { events: [{ seq: 1, type: "content", payload: { text: "ok" } }], next_seq: 1, done: true };
    }) as unknown as typeof platformFetch);
    const { result } = renderHook(() =>
      useLearnerChat({ taskType: "home_chat", conversationId: "c1" }),
    );

    await act(async () => {
      await result.current.send("hi");
    });

    expect(result.current.error).toBe("You have reached the tutor limit for now. Try again later.");
    expect(result.current.busy).toBe(false);
    expect(result.current.messages).toEqual([
      expect.objectContaining({ role: "user", content: "hi" }),
    ]);

    await act(async () => {
      await result.current.send("again");
    });

    expect(posts).toBe(2);
    expect(result.current.error).toBe("");
  });
});
