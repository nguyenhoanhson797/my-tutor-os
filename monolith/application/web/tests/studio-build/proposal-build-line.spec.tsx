import { cleanup, render, screen, waitFor } from "@testing-library/react";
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
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>("@/shared/api/platform");
  return { ...actual, platformFetch: vi.fn() };
});

const fetchMock = vi.mocked(platformFetch);

const COURSE = "22222222-2222-4222-8222-222222222222";
const TASK = "33333333-3333-4333-8333-333333333333";
const RETRY_TASK = "44444444-4444-4444-8444-444444444444";

const PLAN = {
  seq: 1,
  type: "status",
  payload: {
    code: "course_build.started",
    text: "Building 2 lessons",
    course_id: COURSE,
    lesson_count: 2,
    concurrency: 3,
    plan: [
      { module_id: "m-1", module_title: "Basics", lesson_id: "l-1", title: "Variables", needs: ["writer", "quiz"] },
      { module_id: "m-1", module_title: "Basics", lesson_id: "l-2", title: "Loops", needs: ["writer", "quiz"] },
    ],
  },
};

const CREATE = {
  id: TASK,
  kind: "create_course",
  status: "pending",
  base_revision: 0,
  summary: "Create course Basic Python (1 modules, 2 lessons)",
  ops: 1,
  changes: ["Create course Basic Python (1 modules, 2 lessons)"],
};

const TARGET = { kind: "course", id: COURSE, title: "Basic Python", action: "created" };

/** The build's task view and event log, as the server answers them. */
function serveBuild(state: "running" | "succeeded" | "cancelled", extra: unknown[] = []) {
  fetchMock.mockImplementation(async (path: string, options?: PlatformFetchOptions) => {
    if (options?.method === "POST" && path === `/agent/courses/${COURSE}/build`) {
      return { id: RETRY_TASK, state: "queued" };
    }
    if (path.startsWith(`/agent/tasks/${TASK}/events`) || path.startsWith(`/agent/tasks/${RETRY_TASK}/events`)) {
      // The retried build is a new run: its log holds only its own plan, not the old outcome.
      const log = path.includes(RETRY_TASK) ? [PLAN] : [PLAN, ...extra];
      return { events: log, next_seq: log.length + 1, done: true };
    }
    if (path === `/agent/tasks/${TASK}` || path === `/agent/tasks/${RETRY_TASK}`) {
      return { id: path.endsWith(RETRY_TASK) ? RETRY_TASK : TASK, state };
    }
    return {};
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  resetProposalDecisions();
});

afterEach(() => {
  cleanup();
});

describe("the build line on an accepted course card", () => {
  it("opens the chat panel from the line, and the panel shows the agents and the progress", async () => {
    serveBuild("running");
    const stored = readProposal({ ...CREATE, status: "accepted", target: TARGET, build: { task_id: TASK } })!;
    render(<ProposalCard proposal={stored} />);

    const line = screen.getByRole("button", { name: "Building your course..." });
    expect(line).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(line);

    expect(line).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByRole("heading", { name: "Building your course" })).toBeInTheDocument();
    expect(await screen.findByText("0 of 2 lessons finished")).toBeInTheDocument();
    expect(screen.getByText("Orchestrator")).toBeInTheDocument();
  });

  it("reloads with its line from the stored proposal, and asks the server for nothing to accept", async () => {
    serveBuild("running");
    const stored = readProposal({ ...CREATE, status: "accepted", target: TARGET, build: { task_id: TASK } })!;
    render(<ProposalCard proposal={stored} />);

    expect(screen.getByRole("button", { name: "Building your course..." })).toBeInTheDocument();
    expect(await screen.findByText("Building")).toBeInTheDocument();
    const posts = fetchMock.mock.calls.filter(([, options]) => options?.method === "POST");
    expect(posts).toHaveLength(0);
  });

  it("shows no line for a stored accepted card that kept no build id", () => {
    fetchMock.mockResolvedValue({});
    const stored = readProposal({ ...CREATE, status: "accepted", target: TARGET })!;
    render(<ProposalCard proposal={stored} />);

    expect(screen.queryByRole("button", { name: "Building your course..." })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("follows a retry to the new build task, so the panel and the line track the new build", async () => {
    serveBuild("cancelled", [
      { seq: 2, type: "status", payload: { code: "course_build.cancelled", text: "Build cancelled", lessons_done: 0, lessons_failed: 0 } },
    ]);
    const stored = readProposal({ ...CREATE, status: "accepted", target: TARGET, build: { task_id: TASK } })!;
    render(<ProposalCard proposal={stored} />);

    await userEvent.click(screen.getByRole("button", { name: "Building your course..." }));
    await userEvent.click(await screen.findByRole("button", { name: "Retry failed lessons" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `/agent/courses/${COURSE}/build`,
        expect.objectContaining({ method: "POST" }),
      ),
    );
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([path]) => String(path).startsWith(`/agent/tasks/${RETRY_TASK}/events`))).toBe(true),
    );
    await waitFor(() => expect(screen.getAllByText("Building").length).toBeGreaterThan(0));
  });
});

describe("readProposal keeps the build id", () => {
  it("reads build.task_id from the stored payload, and is null without one", () => {
    expect(readProposal({ ...CREATE, build: { task_id: TASK } })?.buildTaskId).toBe(TASK);
    expect(readProposal({ ...CREATE })?.buildTaskId).toBeNull();
    expect(readProposal({ ...CREATE, build: { task_id: "   " } })?.buildTaskId).toBeNull();
  });
});
