import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useLearnerChat } from "@/features/learner-home/useLearnerChat";
import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";
import { ProposalCard, resetProposalDecisions } from "@/shared/chat/ProposalCard";
import { readProposal } from "@/shared/chat/proposal";
import type { ChatProposal } from "@/shared/chat/proposal";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values[name])) : key,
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

const PAYLOAD = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "course_ops",
  status: "pending",
  base_revision: 4,
  summary: "Add module Fractions; Add lesson Halves",
  ops: 2,
  changes: ["Add module Fractions", "Add lesson Halves"],
};

beforeEach(() => {
  fetchMock.mockReset();
  resetProposalDecisions();
});

afterEach(cleanup);

describe("readProposal", () => {
  it("maps the proposal event payload", () => {
    expect(readProposal(PAYLOAD)).toEqual({
      id: PAYLOAD.id,
      kind: "course_ops",
      status: "pending",
      summary: "Add module Fractions; Add lesson Halves",
      changes: ["Add module Fractions", "Add lesson Halves"],
      ops: 2,
      baseRevision: 4,
      preview: null,
      target: null,
      buildTaskId: null,
    });
  });

  it("has nothing to draw without an id", () => {
    expect(readProposal({ summary: "x", ops: 1 })).toBeNull();
    expect(readProposal(undefined)).toBeNull();
  });

  // An older backend sent only the summary, base revision and op count.
  it("falls back to the summary lines for an older payload", () => {
    const old = { id: "p1", summary: "Add block; Update block", ops: 2, base_revision: 1 };
    expect(readProposal(old)).toMatchObject({
      kind: "course_ops",
      changes: ["Add block", "Update block"],
    });
  });

  it.each([
    ["create_course", "create_course"],
    ["path", "path"],
    ["something_new", "course_ops"],
  ])("reads kind %s as %s", (kind, expected) => {
    expect(readProposal({ ...PAYLOAD, kind })?.kind).toBe(expected);
  });
});

function proposal(overrides: Partial<ChatProposal> = {}): ChatProposal {
  return { ...readProposal(PAYLOAD)!, ...overrides };
}

describe("ProposalCard", () => {
  it.each([
    ["course_ops", "Proposed course change"],
    ["create_course", "Proposed new course"],
    ["path", "Proposed learning path change"],
  ] as const)("shows what a %s proposal will change", (kind, heading) => {
    render(<ProposalCard proposal={proposal({ kind })} />);
    expect(screen.getByText(heading)).toBeInTheDocument();
    expect(screen.getByText("Add module Fractions")).toBeInTheDocument();
    expect(screen.getByText("Add lesson Halves")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
  });

  it("accepts through the proposal endpoint, guarded by the base revision", async () => {
    fetchMock.mockResolvedValue({});
    const onDecided = vi.fn();
    render(<ProposalCard proposal={proposal()} onDecided={onDecided} />);

    await userEvent.click(screen.getByRole("button", { name: "Accept" }));

    expect(fetchMock).toHaveBeenCalledWith(`/proposals/${PAYLOAD.id}/accept`, {
      method: "POST",
      revision: 4,
    });
    expect(await screen.findByText("Accepted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(onDecided).toHaveBeenCalledWith("accepted");
  });

  // A new course has no revision; the server refuses an If-Match of zero.
  it("sends no revision for a proposal that creates something new", async () => {
    fetchMock.mockResolvedValue({});
    render(<ProposalCard proposal={proposal({ kind: "create_course", baseRevision: 0 })} />);
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    const request = fetchMock.mock.calls[0][1] as PlatformFetchOptions;
    expect(request.revision).toBeUndefined();
  });

  it("rejects through the discard endpoint", async () => {
    fetchMock.mockResolvedValue({});
    render(<ProposalCard proposal={proposal()} />);

    await userEvent.click(screen.getByRole("button", { name: "Reject" }));

    expect(fetchMock).toHaveBeenCalledWith(`/proposals/${PAYLOAD.id}/discard`, { method: "POST" });
    expect(await screen.findByText("Rejected")).toBeInTheDocument();
  });

  it("holds both buttons until the turn has finished", () => {
    render(<ProposalCard proposal={proposal()} ready={false} />);
    expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
    expect(screen.getByText("Waiting for the agent to finish…")).toBeInTheDocument();
  });

  it("says a stale proposal is out of date and stops offering Accept", async () => {
    fetchMock.mockRejectedValue(
      new PlatformApiError(409, { code: "proposal_stale", message: "stale" } as never),
    );
    render(<ProposalCard proposal={proposal()} />);

    await userEvent.click(screen.getByRole("button", { name: "Accept" }));

    expect(
      await screen.findByText("This proposal is out of date. Ask the agent to propose it again."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
  });

  it("lets the person retry after a failed save", async () => {
    fetchMock.mockRejectedValueOnce(new Error("network"));
    render(<ProposalCard proposal={proposal()} />);

    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(
      await screen.findByText("The proposal could not be saved. Please retry."),
    ).toBeInTheDocument();

    fetchMock.mockResolvedValueOnce({});
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(screen.getByText("Accepted")).toBeInTheDocument());
  });

  it("remembers a decision when the card is drawn again", async () => {
    fetchMock.mockResolvedValue({});
    const first = render(<ProposalCard proposal={proposal()} />);
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    await screen.findByText("Accepted");
    first.unmount();

    render(<ProposalCard proposal={proposal()} />);
    expect(screen.getByText("Accepted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });
});

describe("useLearnerChat proposal events", () => {
  function turn(events: unknown[], done = true) {
    fetchMock.mockImplementation((async (path: string, request?: PlatformFetchOptions) => {
      if (request?.method === "POST") return { id: "t1" };
      if (path.includes("/events")) {
        return { events, next_seq: events.length, done };
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
  }

  // The failure this pins: the proposal event was ignored, so a staged change
  // never reached the owner and there was nothing to accept.
  it("puts the staged change on the turn's message, under its text", async () => {
    turn([
      {
        seq: 1,
        type: "tool_call",
        payload: {
          name: "propose.add_module",
          call_id: "c1",
          label: "Proposing a new module",
          kind: "propose",
        },
      },
      { seq: 2, type: "tool_result", payload: { call_id: "c1", ok: true } },
      { seq: 3, type: "proposal", payload: PAYLOAD },
      { seq: 4, type: "content", payload: { text: "I staged two changes." } },
    ]);
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("Add fractions");
    });

    const reply = result.current.messages.at(-1)!;
    expect(reply).toMatchObject({
      role: "ai",
      content: "I staged two changes.",
      proposalReady: true,
      proposal: { id: PAYLOAD.id, changes: ["Add module Fractions", "Add lesson Halves"] },
    });
    expect(reply.timeline).toHaveLength(1);
    // One message for the turn, not a card beside the text.
    expect(result.current.messages).toHaveLength(2);
  });

  it("holds the card until the job is final", async () => {
    turn([{ seq: 1, type: "proposal", payload: PAYLOAD }], false);
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      void result.current.send("Add fractions");
    });
    await waitFor(() => expect(result.current.messages.at(-1)?.proposal).toBeDefined());
    expect(result.current.messages.at(-1)?.proposalReady).toBe(false);
  });

  it("drops the card of a turn that failed", async () => {
    turn([
      { seq: 1, type: "proposal", payload: PAYLOAD },
      { seq: 2, type: "error", payload: { code: "provider_unavailable" } },
    ]);
    const { result } = renderHook(() => useLearnerChat({ taskType: "home_chat" }));

    await act(async () => {
      await result.current.send("Add fractions");
    });

    expect(result.current.messages.some(message => message.proposal)).toBe(false);
    expect(result.current.error).not.toBe("");
  });
});
