import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";
import { ProposalCard, resetProposalDecisions } from "@/shared/chat/ProposalCard";
import { readProposal } from "@/shared/chat/proposal";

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
const LESSON_ID = "44444444-4444-4444-8444-444444444444";

const CREATE = {
  id: PROPOSAL_ID,
  kind: "create_course",
  status: "pending",
  base_revision: 0,
  summary: "Create course Basic Python (2 modules, 3 lessons)",
  ops: 1,
  changes: ["Create course Basic Python (2 modules, 3 lessons)"],
  preview: {
    outline: [
      { title: "Start", lessons: ["Install Python", "Say hello"] },
      { title: "Loops", lessons: ["For loops"] },
    ],
  },
};

beforeEach(() => {
  fetchMock.mockReset();
  resetProposalDecisions();
});

afterEach(cleanup);

describe("the result of an accept", () => {
  it("turns the card into the course it created, with a button that opens it", async () => {
    fetchMock.mockResolvedValue({
      target: { kind: "course", id: COURSE_ID, title: "Basic Python", action: "created" },
    });
    render(<ProposalCard proposal={readProposal(CREATE)!} />);

    await userEvent.click(screen.getByRole("button", { name: "Accept" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Course Basic Python created");
    expect(screen.getByText("Open it, or tell me what to build next.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open course" })).toHaveAttribute(
      "href",
      `/create/courses/${COURSE_ID}/builder`,
    );
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });

  it("says an edit was updated and opens the course it changed", async () => {
    fetchMock.mockResolvedValue({
      target: { kind: "course", id: COURSE_ID, title: "Basic Python", action: "updated" },
    });
    render(
      <ProposalCard
        proposal={readProposal({
          id: PROPOSAL_ID,
          status: "pending",
          base_revision: 4,
          summary: "Update lesson",
          changes: ["Update lesson"],
          ops: 1,
        })!}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Accept" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Course Basic Python updated");
    expect(screen.getByText("Open it to see the change.")).toBeInTheDocument();
  });

  it("opens a path it created at the path editor", async () => {
    fetchMock.mockResolvedValue({
      target: { kind: "path", id: PATH_ID, title: "Python path", action: "created" },
    });
    render(<ProposalCard proposal={readProposal({ ...CREATE, kind: "path" })!} />);

    await userEvent.click(screen.getByRole("button", { name: "Accept" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Path Python path created");
    expect(screen.getByRole("link", { name: "Open path" })).toHaveAttribute(
      "href",
      `/create/paths/${PATH_ID}`,
    );
  });

  // The background build a new course starts on accept; the build panel comes in its own change.
  it("says the course is being built when the accept starts a build", async () => {
    fetchMock.mockResolvedValue({
      target: { kind: "course", id: COURSE_ID, title: "Basic Python", action: "created" },
      build: { task_id: "task-build-1" },
    });
    render(<ProposalCard proposal={readProposal(CREATE)!} />);

    await userEvent.click(screen.getByRole("button", { name: "Accept" }));

    expect(await screen.findByText("Building your course...")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open course" })).toHaveAttribute(
      "href",
      `/create/courses/${COURSE_ID}/builder`,
    );
  });

  it("draws a stored accepted proposal as its result, without asking the server again", () => {
    const stored = readProposal({
      ...CREATE,
      status: "accepted",
      target: { kind: "course", id: COURSE_ID, title: "Basic Python", action: "created" },
    })!;
    render(<ProposalCard proposal={stored} />);

    expect(screen.getByRole("status")).toHaveTextContent("Course Basic Python created");
    expect(screen.getByRole("link", { name: "Open course" })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("opens the lesson an accept edited, in the builder, and only when one lesson changed", async () => {
    const edit = readProposal({
      id: PROPOSAL_ID,
      status: "pending",
      base_revision: 4,
      summary: "Update lesson",
      changes: ["Update lesson"],
      ops: 1,
    })!;
    fetchMock.mockResolvedValueOnce({
      target: {
        kind: "course",
        id: COURSE_ID,
        title: "Basic Python",
        action: "updated",
        lesson_id: LESSON_ID,
      },
    });
    const { unmount } = render(<ProposalCard proposal={edit} />);
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(await screen.findByRole("link", { name: "Open lesson" })).toHaveAttribute(
      "href",
      `/create/courses/${COURSE_ID}/builder?lesson=${LESSON_ID}`,
    );
    unmount();
    resetProposalDecisions();

    fetchMock.mockResolvedValueOnce({
      target: { kind: "course", id: COURSE_ID, title: "Basic Python", action: "updated" },
    });
    render(<ProposalCard proposal={edit} />);
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Course Basic Python updated");
    expect(screen.queryByRole("link", { name: "Open lesson" })).toBeNull();
  });
});

describe("what the card shows before the person accepts", () => {
  it("lists a new course's modules, with only the first one open", () => {
    render(<ProposalCard proposal={readProposal(CREATE)!} />);

    const start = screen.getByText("Start").closest("details")!;
    const loops = screen.getByText("Loops").closest("details")!;
    expect(start.open).toBe(true);
    expect(loops.open).toBe(false);
    expect(within(start).getByText("Install Python")).toBeInTheDocument();
    expect(within(start).getByText("Say hello")).toBeInTheDocument();
    expect(screen.getByText("Lessons: 2")).toBeInTheDocument();
  });

  it("makes each module a native summary control, which the keyboard can open", () => {
    render(<ProposalCard proposal={readProposal(CREATE)!} />);
    const summary = screen.getByText("Loops").closest("summary");
    expect(summary).not.toBeNull();
    expect(summary!.closest("details")!.open).toBe(false);
  });

  it("shows a path edit's courses before and after", () => {
    const path = readProposal({
      id: PROPOSAL_ID,
      kind: "path",
      status: "pending",
      path_id: PATH_ID,
      base_revision: 3,
      summary: "Change path: 2 edit(s), 2 courses after",
      ops: 2,
      changes: ["Change path: 2 edit(s), 2 courses after"],
      preview: { before: ["Loops", "Intro"], after: ["Intro", "Functions"] },
    })!;
    render(<ProposalCard proposal={path} />);

    const before = screen.getByText("Before").parentElement!;
    const after = screen.getByText("After").parentElement!;
    expect(within(before).getByText("Loops")).toBeInTheDocument();
    expect(within(after).getByText("Functions")).toBeInTheDocument();
    expect(within(after).queryByText("Loops")).toBeNull();
  });

  it("shows each field an edit replaces, with its before and after", () => {
    const edit = readProposal({
      id: PROPOSAL_ID,
      kind: "course_ops",
      status: "pending",
      base_revision: 4,
      summary: "Update lesson",
      ops: 1,
      changes: ["Update lesson"],
      preview: {
        fields: [{ scope: "lesson", field: "title", before: "Lesson", after: "Lesson, renamed" }],
      },
    })!;
    render(<ProposalCard proposal={edit} />);

    expect(screen.getByText("Lesson: Title")).toBeInTheDocument();
    expect(screen.getByText("Lesson, renamed")).toBeInTheDocument();
  });

  it("sends the accept with no revision for a new course", async () => {
    fetchMock.mockResolvedValue({});
    render(<ProposalCard proposal={readProposal(CREATE)!} />);
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    const request = fetchMock.mock.calls[0][1] as PlatformFetchOptions;
    expect(request.revision).toBeUndefined();
  });
});
