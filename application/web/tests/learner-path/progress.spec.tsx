import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import { ProgressPage } from "@/features/learning-path/ProgressPage";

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

const enrollments = {
  items: [
    {
      id: "e1",
      release_id: "r1",
      course_id: "c1",
      learner_id: "u1",
      status: "active",
      resume_lesson_id: "l1",
      completed_lesson_ids: ["l1"],
      progress_percent: 50,
      current_lesson_id: "l2",
      current_lesson_title: "State Management",
      module_title: "Frontend",
      percent: 50,
      last_activity_at: "2026-04-29T10:00:00Z",
      counts: { modules: 2, lessons: 4, assessments: 1 },
    },
    {
      id: "e2",
      release_id: "r2",
      course_id: "c2",
      learner_id: "u1",
      status: "completed",
      resume_lesson_id: null,
      completed_lesson_ids: ["x1"],
      progress_percent: 100,
      current_lesson_id: null,
      current_lesson_title: null,
      module_title: null,
      percent: 100,
      last_activity_at: "2026-04-20T10:00:00Z",
      counts: { modules: 1, lessons: 1, assessments: 0 },
    },
  ],
  next_cursor: null,
};

const courses = {
  items: [
    {
      id: "c1",
      title: "Fullstack Engineering",
      creator_display_name: "Ada",
      module_count: 2,
      enrolled: true,
      grant_source: "enrolled",
      release_id: "r1",
    },
    {
      id: "c2",
      title: "Data Science Basics",
      creator_display_name: "Grace",
      module_count: 1,
      enrolled: true,
      grant_source: "enrolled",
      release_id: "r2",
    },
  ],
  next_cursor: null,
};

const streak = {
  current_days: 5,
  longest_days: 12,
  week: [
    { date: "2026-04-27", active: true },
    { date: "2026-04-28", active: true },
    { date: "2026-04-29", active: true },
  ],
};

const topics = [
  { topic: "React", level: "strong", score: 0.9 },
  { topic: "SQL", level: "developing", score: 0.5 },
  { topic: "Docker", level: "new", score: null },
];

function respond(path: string): unknown {
  const base = path.split("?")[0];
  if (base === "/me/streak") return streak;
  if (base === "/mastery/topics") return topics;
  if (base === "/enrollments") return enrollments;
  if (base === "/courses/accessible") return courses;
  if (base === "/learning-profile") {
    return { revision: 1, availability: [], preferences: { time_zone: "UTC" } };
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

describe("progress", () => {
  it("shows the streak, topic mastery and completions", async () => {
    render(<ProgressPage />);

    // The stat tile and the streak card both read "5 days" now.
    expect((await screen.findAllByText("5 days")).length).toBeGreaterThan(0);
    expect(screen.getByText("Longest streak: 12 days")).toBeInTheDocument();
    expect(screen.getByText("React")).toBeInTheDocument();
    expect(screen.getAllByText("Strong").length).toBeGreaterThan(0);
    expect(screen.getByText("SQL")).toBeInTheDocument();
    expect(screen.getAllByText("Developing").length).toBeGreaterThan(0);
    expect(screen.getByText("Data Science Basics")).toBeInTheDocument();
    expect(screen.getByText("1 of 2 courses completed")).toBeInTheDocument();
    expect(screen.getByLabelText("Active on 2026-04-29")).toBeInTheDocument();
  });

  // The failure this pins: a "Certificates earned" tile for a feature the product does not have.
  it("counts lessons completed from the learner's own records and claims no certificates", async () => {
    render(<ProgressPage />);
    await screen.findByText("Data Science Basics");

    expect(screen.queryByText(/certificate/i)).not.toBeInTheDocument();
    const tile = within(screen.getByText("Lessons completed").parentElement as HTMLElement);
    expect(tile.getByText("2")).toBeInTheDocument();
  });

  it("keeps the heading order: one h1, the cards at h2, nothing skipped", async () => {
    render(<ProgressPage />);
    await screen.findByText("Data Science Basics");

    expect(screen.getAllByRole("heading", { level: 1 }).map(heading => heading.textContent)).toEqual(["Progress"]);
    expect(screen.getAllByRole("heading", { level: 2 }).map(heading => heading.textContent)).toEqual([
      "Learning streak",
      "Topic mastery",
      "Completed courses",
    ]);
    expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(0);
  });

  it("shows loading, empty and error states", async () => {
    vi.mocked(platformFetch).mockImplementation(() => new Promise(() => undefined) as never);
    const { unmount } = render(<ProgressPage />);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
    unmount();

    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      const base = path.split("?")[0];
      if (base === "/me/streak") return { current_days: 0, longest_days: 0, week: [] } as never;
      if (base === "/mastery/topics") return [] as never;
      if (base === "/learning-profile") {
        return { revision: 1, availability: [], preferences: {} } as never;
      }
      return { items: [], next_cursor: null } as never;
    });
    const empty = render(<ProgressPage />);
    expect(
      await screen.findByText("No topic mastery yet. Complete a graded assessment to see topics here."),
    ).toBeInTheDocument();
    expect(screen.getByText("No completed courses yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse courses" })).toHaveAttribute("href", "/discover");
    empty.unmount();

    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/me/streak") throw new Error("offline");
      return respond(path) as never;
    });
    render(<ProgressPage />);
    // One coalesced banner instead of a per-card error line; the other panels stay.
    expect(
      await screen.findByText("Some of your progress data could not be loaded."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Your streak could not be loaded.")).not.toBeInTheDocument();
    expect(screen.getByText("React")).toBeInTheDocument();
    // The streak KPI is honest about the missing panel.
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);

    // Retry reloads every panel; the streak recovers when the endpoint does.
    vi.mocked(platformFetch).mockImplementation(async (path: string) => respond(path) as never);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect((await screen.findAllByText("5 days")).length).toBeGreaterThan(0);
    expect(
      screen.queryByText("Some of your progress data could not be loaded."),
    ).not.toBeInTheDocument();
  });
});
