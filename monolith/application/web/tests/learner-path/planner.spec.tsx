import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import { PlannerPage } from "@/features/learning-path/PlannerPage";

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

const schedule = {
  items: [
    {
      lesson_id: "l1",
      title: "React Components",
      date: "2026-05-01",
      minutes: 15,
      kind: "lesson" as const,
      status: "scheduled" as const,
      rationale: "Continue the pinned sequence",
    },
    {
      lesson_id: "l2",
      title: "State Management",
      date: "2026-05-02",
      minutes: 20,
      kind: "lesson" as const,
      status: "scheduled" as const,
      rationale: "Next lesson after React Components",
    },
  ],
  assumptions: ["25 minutes per unestimated lesson"],
  unscheduled: [],
  rationale: "Pinned course sequence and your explicit availability.",
  personalization: true,
  availability: [
    { date: "2026-05-01", minutes: 60 },
    { date: "2026-05-02", minutes: 60 },
    { date: "2026-05-03", minutes: 60 },
  ],
};

const accepted = {
  id: "p1",
  goal_id: "g1",
  revision: 3,
  state: "accepted" as const,
  schedule,
};

const proposed = {
  ...accepted,
  id: "p2",
  revision: 2,
  state: "proposed" as const,
};

function respond(path: string): unknown {
  const base = path.split("?")[0];
  if (base === "/plans") return { items: [accepted], next_cursor: null };
  if (base === "/learning-profile") {
    return { revision: 1, availability: schedule.availability, preferences: { time_zone: "UTC" } };
  }
  if (base === "/plans/p1" || base === "/plans/p2") {
    return { ...accepted, schedule };
  }
  return {};
}

beforeEach(() => {
  vi.mocked(platformFetch).mockImplementation(async (path: string) => respond(path) as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("planner", () => {
  it("shows the plan agenda and calendar", async () => {
    render(<PlannerPage />);

    expect(await screen.findByText("React Components")).toBeInTheDocument();
    expect(screen.getByText("State Management")).toBeInTheDocument();
    expect(screen.getByText("Pinned course sequence and your explicit availability.")).toBeInTheDocument();
    expect(screen.getByText("Continue the pinned sequence")).toBeInTheDocument();
    expect(screen.getByText("Accepted schedule")).toBeInTheDocument();
  });

  it("reschedules an item through the plan PATCH with If-Match", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path.split("?")[0] === "/plans/p1" && options?.method === "PATCH") {
        return { ...accepted, revision: 4, schedule } as never;
      }
      return respond(path) as never;
    });
    render(<PlannerPage />);
    await screen.findByText("React Components");

    const date = screen.getByLabelText("New date for React Components");
    fireEvent.change(date, { target: { value: "2026-05-03" } });
    fireEvent.click(screen.getByRole("button", { name: "Reschedule React Components" }));

    await waitFor(() => expect(screen.getByText("Schedule updated.")).toBeInTheDocument());
    const call = vi
      .mocked(platformFetch)
      .mock.calls.find(
        ([path, options]) =>
          String(path) === "/plans/p1" &&
          (options as { method?: string } | undefined)?.method === "PATCH",
      );
    expect(call?.[1]).toMatchObject({
      method: "PATCH",
      revision: 3,
      body: {
        item_index: 0,
        action: "reschedule",
        date: "2026-05-03",
        minutes: 15,
      },
    });
  });

  it("snoozes and skips a plan item", async () => {
    const patches: unknown[] = [];
    vi.mocked(platformFetch).mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
      if (path.split("?")[0] === "/plans/p1" && options?.method === "PATCH") {
        patches.push(options.body);
        return { ...accepted, revision: accepted.revision + patches.length, schedule } as never;
      }
      return respond(path) as never;
    });
    render(<PlannerPage />);
    await screen.findByText("State Management");

    fireEvent.click(screen.getByRole("button", { name: "Snooze State Management" }));
    await waitFor(() => expect(patches.length).toBe(1));
    expect(patches[0]).toMatchObject({
      item_index: 1,
      action: "snooze",
      date: "2026-05-03",
      minutes: 20,
    });

    fireEvent.click(screen.getByRole("button", { name: "Skip React Components" }));
    await waitFor(() => expect(patches.length).toBe(2));
    expect(patches[1]).toMatchObject({ item_index: 0, action: "skip" });
  });

  it("accepts a proposed plan", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path.split("?")[0] === "/plans") {
        return { items: [accepted, proposed], next_cursor: null } as never;
      }
      if (path === "/plans/p2/accept" && options?.method === "POST") {
        return { ...proposed, state: "accepted", revision: 3 } as never;
      }
      return respond(path) as never;
    });
    render(<PlannerPage />);
    await screen.findByText("Proposed schedule");

    fireEvent.click(screen.getAllByRole("button", { name: "Accept this proposal" })[0]);

    await waitFor(() =>
      expect(
        vi.mocked(platformFetch).mock.calls.some(([path]) => String(path) === "/plans/p2/accept"),
      ).toBe(true),
    );
    const call = vi
      .mocked(platformFetch)
      .mock.calls.find(([path]) => String(path) === "/plans/p2/accept");
    expect(call?.[1]).toMatchObject({ method: "POST", revision: 2 });
  });

  // The failure this pins: a bare "Priority" select of 1-5 never says whether 1 is first or last.
  it("says what the priority numbers mean where a goal is created", async () => {
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (path.split("?")[0] === "/enrollments") {
        return { items: [{ id: "e1", course_id: "c1" }], next_cursor: null } as never;
      }
      return respond(path) as never;
    });
    render(<PlannerPage />);
    await screen.findByText("React Components");

    fireEvent.click(screen.getAllByRole("button", { name: "New goal" })[0]);

    expect(await screen.findByText("Priority (1 highest)")).toBeInTheDocument();
    expect(screen.queryByText("Priority")).not.toBeInTheDocument();
  });

  it("shows loading, empty and error states", async () => {
    vi.mocked(platformFetch).mockImplementation(() => new Promise(() => undefined) as never);
    const { unmount } = render(<PlannerPage />);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
    unmount();

    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      const base = path.split("?")[0];
      if (base === "/plans") return { items: [], next_cursor: null } as never;
      if (base === "/learning-profile") {
        return { revision: 1, availability: [], preferences: {} } as never;
      }
      return {} as never;
    });
    const empty = render(<PlannerPage />);
    expect(
      await screen.findByText("No plans yet. Create a goal and propose a schedule."),
    ).toBeInTheDocument();
    empty.unmount();

    vi.mocked(platformFetch).mockImplementation(async () => {
      throw new Error("offline");
    });
    render(<PlannerPage />);
    expect(await screen.findByText("Your plans could not be loaded.")).toBeInTheDocument();
  });
});
