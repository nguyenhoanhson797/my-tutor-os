import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toChatMessages } from "@/features/learner-home/homeThreads";
import { useLearnerChat } from "@/features/learner-home/useLearnerChat";
import type { ConversationView } from "@/features/learner-home/types";
import { platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";
import { NavigationButtons, RememberedNote } from "@/shared/chat/NavigationButtons";
import { ProposalCard, resetProposalDecisions } from "@/shared/chat/ProposalCard";
import { readNavigation, readRemembered } from "@/shared/chat/navigation";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values[name])) : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/shared/api/platform", async () => {
  const actual =
    await vi.importActual<typeof import("@/shared/api/platform")>("@/shared/api/platform");
  return { ...actual, platformFetch: vi.fn() };
});

const fetchMock = vi.mocked(platformFetch);

const PROPOSAL_ID = "11111111-1111-4111-8111-111111111111";
const COURSE_ID = "22222222-2222-4222-8222-222222222222";
const PATH_ID = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  fetchMock.mockReset();
  resetProposalDecisions();
});

afterEach(cleanup);

describe("the buttons the agent offers", () => {
  it("opens a course at its editor, labelled with its title", () => {
    render(
      <NavigationButtons items={[{ kind: "course", id: COURSE_ID, title: "Basic Python" }]} />,
    );
    const link = screen.getByRole("link", { name: "Open Basic Python" });
    expect(link).toHaveAttribute("href", `/create/courses/${COURSE_ID}/builder`);
  });

  it("opens a path at its editor, and falls back to a plain label without a title", () => {
    render(
      <NavigationButtons
        items={[
          { kind: "path", id: PATH_ID, title: "" },
          { kind: "course", id: COURSE_ID, title: "" },
        ]}
      />,
    );
    expect(screen.getByRole("link", { name: "Open path" })).toHaveAttribute(
      "href",
      `/create/paths/${PATH_ID}`,
    );
    expect(screen.getByRole("link", { name: "Open course" })).toBeInTheDocument();
  });

  it("reads only a well-formed navigate payload", () => {
    expect(readNavigation({ kind: "course", id: COURSE_ID, title: "Basic Python" })).toEqual({
      kind: "course",
      id: COURSE_ID,
      title: "Basic Python",
    });
    expect(readNavigation({ kind: "lesson", id: COURSE_ID, title: "x" })).toBeNull();
    expect(readNavigation({ kind: "course", title: "x" })).toBeNull();
  });
});

describe("the memory a turn kept", () => {
  it("shows each kept fact under the answer", () => {
    render(
      <RememberedNote
        facts={readRemembered([{ category: "scope", text: "Wants to learn Python" }])}
      />,
    );
    expect(screen.getByText("Saved to your memory")).toBeInTheDocument();
    expect(screen.getByText("Wants to learn Python")).toBeInTheDocument();
  });

  it("draws nothing when no fact was kept", () => {
    const { container } = render(<RememberedNote facts={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("live navigate and remembered events", () => {
  function turn(events: unknown[]) {
    fetchMock.mockImplementation((async (path: string, request?: PlatformFetchOptions) => {
      if (request?.method === "POST") return { id: "t1" };
      if (path.includes("/events")) return { events, next_seq: events.length, done: true };
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
  }

  it("puts the offered button and the kept facts on the turn's message", async () => {
    turn([
      {
        seq: 1,
        type: "navigate",
        payload: { kind: "course", id: COURSE_ID, title: "Basic Python" },
      },
      {
        seq: 2,
        type: "remembered",
        payload: { items: [{ category: "scope", text: "Wants Python" }] },
      },
      { seq: 3, type: "content", payload: { text: "It is ready." } },
    ]);
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("Build me a course");
    });

    const reply = result.current.messages.at(-1)!;
    expect(reply.content).toBe("It is ready.");
    expect(reply.navigations).toEqual([{ kind: "course", id: COURSE_ID, title: "Basic Python" }]);
    expect(reply.remembered).toEqual([{ category: "scope", text: "Wants Python" }]);
  });

  it("does not draw the same button twice when an event is replayed", async () => {
    const navigate = {
      seq: 1,
      type: "navigate",
      payload: { kind: "course", id: COURSE_ID, title: "Basic Python" },
    };
    turn([navigate, navigate, { seq: 2, type: "content", payload: { text: "Done." } }]);
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("Open it");
    });

    expect(result.current.messages.at(-1)!.navigations).toHaveLength(1);
  });
});

describe("a reload draws the thread as it was", () => {
  const view: ConversationView = {
    id: "conversation-1",
    course_id: null,
    messages: [
      { role: "user", content: "Build me a course" },
      {
        role: "assistant",
        content: "Here is a course.",
        proposal: {
          id: PROPOSAL_ID,
          kind: "create_course",
          status: "pending",
          base_revision: 0,
          summary: "Create course Basic Python (2 modules, 3 lessons)",
          ops: 1,
          changes: ["Create course Basic Python (2 modules, 3 lessons)"],
          preview: { outline: [{ title: "Start", lessons: ["Install Python"] }] },
        },
        remembered: [{ category: "scope", text: "Wants Python" }],
        navigations: [{ kind: "course", id: COURSE_ID, title: "Basic Python" }],
      },
    ],
  };

  it("brings back the pending card as a card that can still be decided", () => {
    const [user, reply] = toChatMessages(view);
    expect(user.proposal).toBeUndefined();
    expect(reply).toMatchObject({
      proposalReady: true,
      proposal: { id: PROPOSAL_ID, status: "pending", kind: "create_course" },
      remembered: [{ category: "scope", text: "Wants Python" }],
      navigations: [{ kind: "course", id: COURSE_ID, title: "Basic Python" }],
    });

    render(<ProposalCard proposal={reply.proposal!} ready />);
    expect(screen.getByRole("button", { name: "Accept" })).toBeEnabled();
    expect(screen.getByText("Lessons: 1")).toBeInTheDocument();
  });

  it("brings back an accepted card as its result", () => {
    const accepted: ConversationView = {
      ...view,
      messages: [
        view.messages[0],
        {
          ...view.messages[1],
          proposal: {
            ...view.messages[1].proposal!,
            status: "accepted",
            target: { kind: "course", id: COURSE_ID, title: "Basic Python", action: "created" },
          },
        },
      ],
    };
    const [, reply] = toChatMessages(accepted);
    render(<ProposalCard proposal={reply.proposal!} ready />);
    expect(screen.getByRole("status")).toHaveTextContent("Course Basic Python created");
    expect(screen.getByRole("link", { name: "Open course" })).toHaveAttribute(
      "href",
      `/create/courses/${COURSE_ID}/builder`,
    );
  });

  it("leaves a plain answer as plain text", () => {
    const plain: ConversationView = {
      id: "c2",
      course_id: null,
      messages: [{ role: "assistant", content: "Hello." }],
    };
    expect(toChatMessages(plain)).toEqual([{ key: "c2:0", role: "ai", content: "Hello." }]);
  });
});
