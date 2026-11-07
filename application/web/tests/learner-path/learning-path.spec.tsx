import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/features/platform/api";
import { LearningPathPage } from "@/features/learning-path/LearningPathPage";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/features/platform/api", async () => {
  const actual = await vi.importActual<typeof import("@/features/platform/api")>(
    "@/features/platform/api",
  );
  return { ...actual, platformFetch: vi.fn() };
});

const goals = {
  items: [
    {
      id: "g1",
      title: "Become a Fullstack Engineer",
      enrollment_id: "e1",
      target_date: "2026-12-01",
      priority: 1,
      revision: 1,
      status: "active",
      progress: { done: 3, total: 6 },
    },
    {
      id: "g2",
      title: "Finish the SQL track",
      enrollment_id: "e2",
      target_date: "2026-01-01",
      priority: 2,
      revision: 1,
      status: "overdue",
      progress: { done: 1, total: 4 },
    },
  ],
  next_cursor: null,
};

const topics = [
  { topic: "React", level: "strong", score: 0.9 },
  { topic: "SQL", level: "developing", score: 0.5 },
  { topic: "Docker", level: "new", score: null },
];

function respond(path: string): unknown {
  const base = path.split("?")[0];
  if (base === "/goals") return goals;
  if (base === "/mastery/topics") return topics;
  if (base === "/me/streak") {
    return { current_days: 5, longest_days: 12, week: [] };
  }
  return { items: [], next_cursor: null };
}

beforeEach(() => {
  vi.mocked(platformFetch).mockImplementation(async (path: string) => respond(path) as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("learning path", () => {
  it("shows goal progress and the topic map", async () => {
    render(<LearningPathPage />);

    expect(await screen.findByText("Become a Fullstack Engineer")).toBeInTheDocument();
    expect(screen.getByText("3 of 6 lessons")).toBeInTheDocument();
    expect(screen.getByText("Finish the SQL track")).toBeInTheDocument();
    expect(screen.getAllByText("Overdue").length).toBeGreaterThan(0);
    expect(screen.getByText("React")).toBeInTheDocument();
    expect(screen.getByText("SQL")).toBeInTheDocument();
    expect(screen.getByText("Docker")).toBeInTheDocument();
    expect(screen.getAllByText("Strong").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Developing").length).toBeGreaterThan(0);
    expect(screen.getAllByText("New").length).toBeGreaterThan(0);
    expect(screen.getByText("Score 90")).toBeInTheDocument();
  });

  it("shows loading, empty and error states", async () => {
    vi.mocked(platformFetch).mockImplementation(() => new Promise(() => undefined) as never);
    const { unmount } = render(<LearningPathPage />);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
    unmount();

    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      const base = path.split("?")[0];
      if (base === "/mastery/topics") return [] as never;
      return { items: [], next_cursor: null } as never;
    });
    const empty = render(<LearningPathPage />);
    expect(await screen.findByText("No goals yet. Create a goal in the planner.")).toBeInTheDocument();
    expect(
      screen.getByText("No topics yet. Topics appear after graded assessments."),
    ).toBeInTheDocument();
    empty.unmount();

    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/goals") throw new Error("offline");
      return topics as never;
    });
    render(<LearningPathPage />);
    expect(await screen.findByText("Your goals could not be loaded.")).toBeInTheDocument();
    expect(screen.getByText("React")).toBeInTheDocument();
  });
});
