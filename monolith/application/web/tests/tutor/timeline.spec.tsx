import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import { resetStoredActivityCache } from "@/shared/chat/storedActivity";
import { LessonExperience } from "@/features/tutor/LessonExperience";

import { createBackend, type BackendOptions, type Init, type StoredTurnView } from "./fixtures";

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

const storedTurn: StoredTurnView = {
  task_id: "task9",
  anchor_block_id: "r1",
  message: "Why do they add up?",
  reply: "Angles add to 90 degrees.",
  remembered: [],
  turn: "chat",
  created_at: "2026-11-07T10:01:00Z",
};

function mount(options: BackendOptions) {
  const backend = createBackend(options);
  vi.mocked(platformFetch).mockImplementation(
    async (path: string, init?: Init) => backend.respond(path, init) as never,
  );
  render(<LessonExperience enrollmentId="e1" lessonId="l1" initialMode="tutor" />);
  return backend;
}

afterEach(() => {
  cleanup();
  resetStoredActivityCache();
});

describe("the lesson thread on a reload", () => {
  // The failure this pins: a stored turn showed only its text, so reopening a
  // lesson lost the work that produced the answer.
  it("rebuilds a stored turn's timeline from its own task log", async () => {
    mount({
      lead: "only_when_asked",
      completed: ["h1", "r1"],
      turns: [storedTurn],
      taskEvents: taskId =>
        taskId === "task9"
          ? [
              {
                seq: 1,
                type: "tool_call",
                payload: {
                  call_id: "c1",
                  name: "lesson.read",
                  label: "Reading lesson 'Angles'",
                  kind: "read",
                  args: "lesson_id=l1",
                },
              },
              {
                seq: 2,
                type: "tool_result",
                payload: { call_id: "c1", ok: true, summary: "6 blocks", duration_ms: 300 },
              },
              { seq: 3, type: "content", payload: { text: "Angles add to 90 degrees." } },
            ]
          : undefined,
    });

    expect(await screen.findByText("Angles add to 90 degrees.")).toBeInTheDocument();
    // A finished turn folds its rows behind the count.
    const summary = await screen.findByRole("button", { name: "1 step" });
    expect(summary).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(summary);
    expect(screen.getByText("Reading lesson 'Angles'")).toBeInTheDocument();
    expect(screen.getByText(/6 blocks · 300 ms/)).toBeInTheDocument();
  });

  // A thread view that only carries text must render that text, not an error
  // and not an invented timeline.
  it("renders a stored turn that only carries text cleanly", async () => {
    mount({
      lead: "only_when_asked",
      completed: ["h1", "r1"],
      turns: [{ ...storedTurn, reply: "Only the answer was stored." }],
    });

    expect(await screen.findByText("Only the answer was stored.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "1 step" })).not.toBeInTheDocument();
    expect(
      screen.queryByText("The tutor could not answer. Please retry."),
    ).not.toBeInTheDocument();
  });
});
