import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import { invalidateLearnerCache } from "@/features/learner-home/api";
import { HomeCards } from "@/features/learner-home/HomeCards";
import { resetTodayAggregateAvailability } from "@/features/learner-home/todayAggregate";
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

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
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

const streak = {
  current_days: 7,
  longest_days: 12,
  week: [{ date: "2026-04-24", active: true }],
};

const plan = [
  {
    plan_id: "p1",
    lesson_id: "l1",
    title: "React Components",
    date: "2026-04-30",
    minutes: 15,
    kind: "lesson",
    status: "scheduled",
  },
];

/** The standalone reads, verbatim responses (the fallback path). */
function respond(path: string): unknown {
  const base = path.split("?")[0];
  if (base === "/me/streak") return streak;
  if (base === "/plans/today") return plan;
  if (base === "/enrollments") return { items: [enrollment], next_cursor: null };
  if (base === "/releases/r1") return release;
  if (base === "/mastery/topics") return [{ topic: "React", level: "strong", score: 0.9 }];
  if (base === "/goals") return { items: [], next_cursor: null };
  if (base === "/recommendations") return [];
  if (base === "/courses/accessible") return { items: [], next_cursor: null };
  if (base === "/learning-profile") {
    return { revision: 1, availability: [], preferences: { time_zone: "Asia/Tokyo" } };
  }
  if (base === "/catalog/listings") return { items: [] };
  if (base === "/agent/status") return { available: true, reason: null, model: "test-model" };
  return { items: [], next_cursor: null };
}

/** The aggregate answer: every standalone response plus releases resolved. */
function aggregate(overrides: Record<string, unknown> = {}): unknown {
  return {
    streak,
    plan,
    enrollments: { items: [enrollment], next_cursor: null },
    mastery: [{ topic: "React", level: "strong", score: 0.9 }],
    goals: { items: [], next_cursor: null },
    recommendations: [],
    courses: { items: [], next_cursor: null },
    profile: { revision: 1, availability: [], preferences: { time_zone: "Asia/Tokyo" } },
    ratings: { items: [{ release_id: "r1", rating_avg: 4.5, rating_count: 3 }] },
    releases: { r1: release },
    ...overrides,
  };
}

function requestedPaths(): string[] {
  return vi.mocked(platformFetch).mock.calls.map(([path]) => String(path).split("?")[0]);
}

beforeEach(() => {
  invalidateLearnerCache("");
  resetTodayAggregateAvailability();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-04-29T20:30:00Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Today aggregate (item 472 slice 1)", () => {
  it("loads the whole dashboard from one aggregate read plus agent status", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/me/today") return aggregate() as never;
      if (path.split("?")[0] === "/agent/status") return respond(path) as never;
      throw new Error(`unexpected read ${path}`);
    });
    render(<CardsHarness />);

    expect((await screen.findAllByText("React Components")).length).toBeGreaterThan(0);
    expect(await screen.findByText("Learning streak")).toBeInTheDocument();
    // 9 dashboard reads + one release read per enrollment collapsed into the
    // single aggregate; agent status stays its own pin-dependent read.
    expect(new Set(requestedPaths())).toEqual(new Set(["/me/today", "/agent/status"]));
    // Releases arrive inside the aggregate: no per-enrollment release reads.
    expect(requestedPaths().some(path => path.startsWith("/releases/"))).toBe(false);
  });

  it("falls back to the individual reads when the aggregate route is missing (404)", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/me/today") {
        throw new PlatformApiError(404, {
          code: "not_found",
          message: "",
          details: {},
          request_id: "",
        });
      }
      return respond(path) as never;
    });
    render(<CardsHarness />);

    expect((await screen.findAllByText("React Components")).length).toBeGreaterThan(0);
    expect(await screen.findByText("Learning streak")).toBeInTheDocument();
    expect(requestedPaths()).toContain("/me/streak");
    expect(requestedPaths()).toContain("/releases/r1");
  });

  it("falls back to the individual reads when the aggregate errors (500)", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/me/today") {
        throw new PlatformApiError(500, {
          code: "service_unavailable",
          message: "",
          details: {},
          request_id: "",
        });
      }
      return respond(path) as never;
    });
    render(<CardsHarness />);

    expect((await screen.findAllByText("React Components")).length).toBeGreaterThan(0);
    expect(await screen.findByText("Learning streak")).toBeInTheDocument();
    expect(requestedPaths()).toContain("/me/streak");
    expect(requestedPaths()).toContain("/releases/r1");
  });

  it("falls back when the aggregate answer is not the contract shape", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/me/today") return { items: [], next_cursor: null } as never;
      return respond(path) as never;
    });
    render(<CardsHarness />);

    expect((await screen.findAllByText("React Components")).length).toBeGreaterThan(0);
    expect(await screen.findByText("Learning streak")).toBeInTheDocument();
    expect(requestedPaths()).toContain("/me/streak");
  });

  it("keeps the other panels when one aggregate panel is null", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/me/today") return aggregate({ streak: null }) as never;
      return respond(path) as never;
    });
    render(<CardsHarness />);

    expect(await screen.findByText("Your streak could not be loaded.")).toBeInTheDocument();
    expect((await screen.findAllByText("React Components")).length).toBeGreaterThan(0);
    // A null panel is answered by the aggregate itself: no fallback fan-out.
    expect(requestedPaths()).not.toContain("/me/streak");
  });
});
