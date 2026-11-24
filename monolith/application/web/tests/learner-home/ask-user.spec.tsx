import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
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
  return { ...actual, platformFetch: vi.fn() };
});

const fetchMock = vi.mocked(platformFetch);

/** A turn whose only event is the agent's question; the job is still running. */
function ask(question: string, options: string[], done = false, taskId = "t1") {
  let polls = 0;
  fetchMock.mockImplementation((async (path: string, request?: PlatformFetchOptions) => {
    if (request?.method === "POST") return { id: taskId };
    if (path.includes("/events")) {
      polls += 1;
      return {
        events: [{ seq: 1, type: "ask_user", payload: { question, options } }],
        next_seq: 1,
        done,
      };
    }
    throw new Error(`unexpected request ${path}`);
  }) as unknown as typeof platformFetch);
  return () => polls;
}

beforeEach(() => {
  fetchMock.mockReset();
});

afterEach(cleanup);

describe("useLearnerChat ask_user", () => {
  // The failure this pins: the question event was dropped, so the agent's turn
  // looked like a silent answer that never came.
  it("ends the turn with a question card, without waiting for done", async () => {
    const polls = ask("Which level should the course start at?", ["Beginner", "Advanced"]);
    const onSettled = vi.fn();
    const { result } = renderHook(() =>
      useLearnerChat({ taskType: "home_chat", onSettled }),
    );

    await act(async () => {
      await result.current.send("Build me a course");
    });

    expect(result.current.busy).toBe(false);
    expect(result.current.activity).toBeNull();
    expect(polls()).toBe(1);
    expect(result.current.messages.at(-1)).toMatchObject({
      role: "ai",
      content: "Which level should the course start at?",
      question: {
        text: "Which level should the course start at?",
        options: ["Beginner", "Advanced"],
      },
    });
    // The answer starts a new turn; this one published no answer to settle.
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("keeps the answer text the agent wrote before asking", async () => {
    fetchMock.mockImplementation((async (path: string, request?: PlatformFetchOptions) => {
      if (request?.method === "POST") return { id: "t1" };
      if (path.includes("/events")) {
        return {
          events: [
            { seq: 1, type: "content", payload: { text: "Two things to check. " } },
            { seq: 2, type: "ask_user", payload: { question: "Which first?", options: [] } },
          ],
          next_seq: 2,
          done: true,
        };
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
    const { result } = renderHook(() => useLearnerChat({ taskType: "learner_chat" }));

    await act(async () => {
      await result.current.send("hi");
    });

    expect(result.current.messages.map(message => message.content)).toEqual([
      "hi",
      "Two things to check. ",
      "Which first?",
    ]);
    expect(result.current.messages.at(-1)?.question?.options).toEqual([]);
  });

  it("bounds the options and drops blanks", async () => {
    const polls = ask("Pick one", ["", " A ", "B", "C", "D", "E", "F"]);
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("hi");
    });

    expect(polls()).toBe(1);
    expect(result.current.messages.at(-1)?.question?.options).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("starts the next turn with a fresh question state", async () => {
    ask("First question?", ["Yes"]);
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("hi");
    });
    expect(result.current.busy).toBe(false);

    const polls = ask("Second question?", ["No"], false, "t2");
    await act(async () => {
      await result.current.send("Yes");
    });

    expect(polls()).toBe(1);
    expect(result.current.messages.at(-1)?.question?.text).toBe("Second question?");
  });

  // A typed or composer answer is the next turn: the old card must close so it
  // cannot send a second answer.
  it("closes the card when the learner answers in the composer", async () => {
    ask("Which level?", ["Beginner"]);
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("hi");
    });
    expect(result.current.messages.find(message => message.question)?.answered).toBeUndefined();

    fetchMock.mockImplementation((async (path: string, request?: PlatformFetchOptions) => {
      if (request?.method === "POST") return { id: "t2" };
      if (path.includes("/events")) {
        return {
          events: [{ seq: 1, type: "content", payload: { text: "Starting at beginner." } }],
          next_seq: 1,
          done: true,
        };
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);

    await act(async () => {
      await result.current.send("Beginner");
    });

    expect(result.current.messages.find(message => message.question)?.answered).toBe(true);
  });

  // Reload hands back a stored thread. A card is only live as the newest
  // message, so an older question must come back closed.
  it("closes a stored question that is no longer the last message", () => {
    const { result } = renderHook(() =>
      useLearnerChat({
        taskType: "home_chat",
        initialMessages: [
          { key: "u1", role: "user", content: "hi" },
          {
            key: "a1",
            role: "ai",
            content: "Which level?",
            question: { text: "Which level?", options: ["Beginner"] },
          },
          { key: "u2", role: "user", content: "Beginner" },
        ],
      }),
    );

    expect(result.current.messages[1].answered).toBe(true);
  });
});
