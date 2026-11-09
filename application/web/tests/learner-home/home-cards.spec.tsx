import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/features/platform/api";
import { invalidateLearnerCache } from "@/features/learner-home/api";
import { HomeCards } from "@/features/learner-home/HomeCards";
import { useHomeDashboard } from "@/features/learner-home/useHomeDashboard";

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

function CardsHarness() {
  const dashboard = useHomeDashboard();
  return <HomeCards dashboard={dashboard} />;
}

const release = {
  id: "r1",
  course_id: "c1",
  title: "Fullstack Engineering",
  description: "",
  release_number: 2,
  content_hash: "h",
  published_at: "2026-04-01T00:00:00Z",
  modules: [
    {
      id: "m1",
      title: "Frontend Engineering",
      position: 1,
      lessons: [
        { id: "l1", title: "React Components", position: 1, blocks: [] },
        { id: "l2", title: "State Management", position: 2, blocks: [] },
      ],
    },
  ],
};

const enrollment = {
  id: "e1",
  release_id: "r1",
  course_id: "c1",
  learner_id: "u1",
  status: "active",
  resume_lesson_id: "l1",
  completed_lesson_ids: [],
  progress_percent: 38,
  current_lesson_id: "l1",
  current_lesson_title: "React Components",
  module_title: "Frontend Engineering",
  percent: 38,
  last_activity_at: "2026-04-28T10:00:00Z",
  counts: { modules: 4, lessons: 12, assessments: 3 },
};

function respond(path: string): unknown {
  const base = path.split("?")[0];
  if (base === "/me/streak") {
    return {
      current_days: 7,
      longest_days: 12,
      week: [
        { date: "2026-04-24", active: true },
        { date: "2026-04-25", active: true },
        { date: "2026-04-26", active: true },
        { date: "2026-04-27", active: true },
        { date: "2026-04-28", active: true },
        { date: "2026-04-29", active: true },
        { date: "2026-04-30", active: false },
      ],
    };
  }
  if (base === "/plans/today") {
    return [
      {
        plan_id: "p1",
        lesson_id: "l1",
        title: "React Components",
        date: "2026-04-30",
        minutes: 15,
        kind: "lesson",
        status: "scheduled",
      },
      {
        plan_id: "p1",
        lesson_id: "l2",
        title: "State Management",
        date: "2026-04-30",
        minutes: 20,
        kind: "lesson",
        status: "scheduled",
      },
    ];
  }
  if (base === "/enrollments") return { items: [enrollment], next_cursor: null };
  if (base === "/releases/r1") return release;
  if (base === "/mastery/topics") {
    return [
      { topic: "React", level: "strong", score: 0.9 },
      { topic: "SQL", level: "developing", score: 0.5 },
      { topic: "Docker", level: "new", score: null },
    ];
  }
  if (base === "/goals") {
    return {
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
      ],
      next_cursor: null,
    };
  }
  if (base === "/recommendations") {
    return [
      { kind: "lesson", ref: "l2", reason: "Continue State Management" },
      { kind: "course", ref: "c9", reason: "Shared with you" },
      { kind: "review", ref: "l1", reason: "Review React Components" },
    ];
  }
  if (base === "/courses/accessible") {
    return {
      items: [
        {
          id: "c1",
          title: "Fullstack Engineering",
          creator_display_name: "Ada",
          module_count: 4,
          enrolled: true,
          grant_source: "enrolled",
          release_id: "r1",
        },
        {
          id: "c9",
          title: "Database Design",
          creator_display_name: "Grace",
          module_count: 8,
          enrolled: false,
          grant_source: "shared",
          release_id: "r9",
        },
      ],
      next_cursor: null,
    };
  }
  if (base === "/learning-profile") {
    return { revision: 1, availability: [], preferences: { time_zone: "Asia/Tokyo" } };
  }
  if (base === "/agent/status") {
    return { available: true, reason: null, model: "test-model" };
  }
  return { items: [], next_cursor: null };
}

beforeEach(() => {
  // The learner API keeps a short read-through cache; reset it so each test's
  // mock responses are the ones the cards read.
  invalidateLearnerCache("");
  vi.mocked(platformFetch).mockImplementation(async (path: string) => respond(path) as never);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-04-29T20:30:00Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("learner home cards", () => {
  it("renders each card from the learner endpoints", async () => {
    render(<CardsHarness />);

    expect((await screen.findAllByText("React Components")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("State Management").length).toBeGreaterThan(0);
    expect(screen.getByText("Learning streak")).toBeInTheDocument();
    expect(screen.getByText("7 days")).toBeInTheDocument();
    expect(screen.getByText("Strong")).toBeInTheDocument();
    expect(screen.getByText("Developing")).toBeInTheDocument();
  });

  it("starts a plan item at its lesson", async () => {
    render(<CardsHarness />);

    await screen.findAllByText("State Management");
    const starts = screen.getAllByRole("link", { name: "Start" });
    expect(starts.some(link => link.getAttribute("href") === "/learn/courses/e1/lessons/l2")).toBe(
      true,
    );
  });

  it("keeps the card shadow on the recommendation kind badge over the cover art", async () => {
    render(<CardsHarness />);

    await screen.findAllByText("React Components");
    const overlay = document.querySelector<HTMLElement>(".absolute.left-2\\.5.top-2\\.5");
    expect(overlay).not.toBeNull();
    expect(overlay).toHaveClass("shadow-card");
  });

  it("shows a loading state for each card before data arrives", () => {
    vi.mocked(platformFetch).mockImplementation(() => new Promise(() => undefined) as never);
    render(<CardsHarness />);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(1);
  });

  it("shows the start card instead of the grid on a first run", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      const base = path.split("?")[0];
      if (base === "/me/streak") return { current_days: 0, longest_days: 0, week: [] } as never;
      if (base === "/learning-profile") {
        return { revision: 1, availability: [], preferences: {} } as never;
      }
      if (base === "/agent/status") return { available: false, reason: null, model: null } as never;
      if (base === "/plans/today" || base === "/mastery/topics" || base === "/recommendations") {
        return [] as never;
      }
      return { items: [], next_cursor: null } as never;
    });
    render(<CardsHarness />);

    expect(await screen.findByText("Start learning")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Pick a course that matches your goal, or set a goal and let the planner build the schedule.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse courses" })).toHaveAttribute(
      "href",
      "/discover",
    );
    expect(screen.getByRole("link", { name: "Set a learning goal" })).toHaveAttribute(
      "href",
      "/learn/planner",
    );
    // The grid is deliberately not rendered on a first run.
    expect(screen.queryByText("Learning streak")).not.toBeInTheDocument();
    expect(screen.queryByText("Nothing planned for today.")).not.toBeInTheDocument();
  });

  it("lays the cards out on one column of minimum-zero tracks so no card forces the page wider", async () => {
    render(<CardsHarness />);

    const today = await screen.findByText("Your learning today");
    const grid = today.closest(".rounded-card")?.parentElement;
    expect(grid).toHaveClass("grid-cols-1");
  });

  it("lets the Continue learning actions wrap rather than overflow the card", async () => {
    render(<CardsHarness />);

    const card = (await screen.findByText("Continue learning")).closest(".rounded-card");
    if (!card) throw new Error("Continue learning card not rendered");
    const view = within(card as HTMLElement).getByRole("link", { name: "View course" });
    expect(view.parentElement).toHaveClass("flex-wrap");
  });

  it("keeps other cards when one endpoint fails", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/me/streak") throw new Error("offline");
      return respond(path) as never;
    });
    render(<CardsHarness />);

    expect(await screen.findByText("Your streak could not be loaded.")).toBeInTheDocument();
    expect((await screen.findAllByText("React Components")).length).toBeGreaterThan(0);
  });
});
