import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/features/platform/api";
import { OfflineSearch } from "@/features/learner-home/OfflineSearch";
import type { EnrollmentSummaryView } from "@/features/learner-home/types";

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

const enrollment: EnrollmentSummaryView = {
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
  last_activity_at: null,
  counts: { modules: 1, lessons: 2, assessments: 0 },
};

const cloudResults = {
  courses: [{ id: "c1", title: "Cloud Foundations" }],
  lessons: [
    {
      lesson_id: "l9",
      title: "Cloud networking",
      module_title: "Networking",
      course_id: "c1",
      course_title: "Cloud Foundations",
    },
  ],
};

const searchBox = () =>
  screen.getByRole("searchbox", { name: "Search your courses and lessons" });

beforeEach(() => {
  vi.mocked(platformFetch).mockReset();
});

afterEach(cleanup);

describe("offline search", () => {
  it("shows the offline note and the labelled search box", () => {
    render(<OfflineSearch enrollments={[enrollment]} />);

    expect(
      screen.getByText("Your agent is offline. Everything below still works."),
    ).toBeInTheDocument();
    expect(searchBox()).toBeInTheDocument();
  });

  it("lists an enrolled course and its lesson at the exact enrollment href", async () => {
    vi.mocked(platformFetch).mockResolvedValue(cloudResults as never);
    const user = userEvent.setup();
    render(<OfflineSearch enrollments={[enrollment]} />);

    await user.type(searchBox(), "clo{Enter}");

    expect(platformFetch).toHaveBeenCalledWith("/search?q=clo&limit=8");
    expect(await screen.findByRole("link", { name: "Cloud networking" })).toHaveAttribute(
      "href",
      "/learn/courses/e1/lessons/l9",
    );
    expect(screen.getByRole("link", { name: "Cloud Foundations" })).toHaveAttribute(
      "href",
      "/learn/courses/e1",
    );
  });

  it("shows no-match copy and a catalog search link when nothing is found", async () => {
    vi.mocked(platformFetch).mockResolvedValue({ courses: [], lessons: [] } as never);
    const user = userEvent.setup();
    render(<OfflineSearch enrollments={[enrollment]} />);

    await user.type(searchBox(), "xyz{Enter}");

    expect(await screen.findByText("No matches in your courses.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Search the catalog" })).toHaveAttribute(
      "href",
      "/search?q=xyz",
    );
  });

  it("makes no request for a one-character query", async () => {
    const user = userEvent.setup();
    render(<OfflineSearch enrollments={[enrollment]} />);

    await user.type(searchBox(), "c{Enter}");

    expect(platformFetch).not.toHaveBeenCalled();
    expect(screen.queryByText("No matches in your courses.")).not.toBeInTheDocument();
  });

  it("shows a loading state while the search is in flight", async () => {
    vi.mocked(platformFetch).mockReturnValue(new Promise(() => undefined) as never);
    const user = userEvent.setup();
    render(<OfflineSearch enrollments={[enrollment]} />);

    await user.type(searchBox(), "clo{Enter}");

    expect(screen.getByText("Searching…")).toBeInTheDocument();
  });

  it("shows an honest error instead of an empty result when the search fails", async () => {
    vi.mocked(platformFetch).mockRejectedValue(new Error("offline"));
    const user = userEvent.setup();
    render(<OfflineSearch enrollments={[enrollment]} />);

    await user.type(searchBox(), "clo{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Search could not be loaded. Try again.",
    );
    expect(screen.queryByText("No matches in your courses.")).not.toBeInTheDocument();
  });

  it("keeps the newest search when an earlier response arrives last", async () => {
    const resolvers = new Map<string, (value: unknown) => void>();
    vi.mocked(platformFetch).mockImplementation(
      (path: string) =>
        new Promise(resolve => {
          resolvers.set(path, resolve);
        }) as never,
    );
    const user = userEvent.setup();
    render(<OfflineSearch enrollments={[enrollment]} />);

    await user.type(searchBox(), "cl{Enter}");
    await user.clear(searchBox());
    await user.type(searchBox(), "clo{Enter}");

    await act(async () => {
      resolvers.get("/search?q=clo&limit=8")?.(cloudResults);
    });
    expect(await screen.findByRole("link", { name: "Cloud networking" })).toBeInTheDocument();

    await act(async () => {
      resolvers.get("/search?q=cl&limit=8")?.({
        courses: [{ id: "c2", title: "Climate Science" }],
        lessons: [],
      });
    });
    expect(screen.getByRole("link", { name: "Cloud networking" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Climate Science" })).not.toBeInTheDocument();
  });

  it("links a course without an enrollment to the catalog search and omits lesson links", async () => {
    vi.mocked(platformFetch).mockResolvedValue({
      courses: [{ id: "c7", title: "Data Ethics" }],
      lessons: [
        {
          lesson_id: "l20",
          title: "Data consent",
          module_title: "Basics",
          course_id: "c7",
          course_title: "Data Ethics",
        },
      ],
    } as never);
    const user = userEvent.setup();
    render(<OfflineSearch enrollments={[enrollment]} />);

    await user.type(searchBox(), "data{Enter}");

    expect(await screen.findByRole("link", { name: "Data Ethics" })).toHaveAttribute(
      "href",
      "/search?q=Data%20Ethics",
    );
    expect(screen.getByText("Data consent")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Data consent" })).not.toBeInTheDocument();
  });

  it("does not send a learner to the wrong place while enrollments are unknown", async () => {
    vi.mocked(platformFetch).mockResolvedValue(cloudResults as never);
    const user = userEvent.setup();
    const { rerender } = render(<OfflineSearch enrollments={null} />);

    await user.type(searchBox(), "clo{Enter}");

    expect(await screen.findByText("Cloud Foundations")).toBeInTheDocument();
    expect(screen.getByText("Cloud networking")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Cloud Foundations" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Cloud networking" })).not.toBeInTheDocument();

    rerender(<OfflineSearch enrollments={[enrollment]} />);

    expect(await screen.findByRole("link", { name: "Cloud Foundations" })).toHaveAttribute(
      "href",
      "/learn/courses/e1",
    );
    expect(screen.getByRole("link", { name: "Cloud networking" })).toHaveAttribute(
      "href",
      "/learn/courses/e1/lessons/l9",
    );
  });

  it("puts the results region in a container with no gap, so an empty region adds no space", () => {
    render(<OfflineSearch enrollments={[enrollment]} />);

    const region = screen.getByRole("status", { name: "Search results" });
    const container = region.parentElement;
    expect(container).toContainElement(searchBox());
    // A gap-* class on this container would space the empty region (the old Stack gap-3 did).
    expect(Array.from(container?.classList ?? []).filter(name => name.startsWith("gap-"))).toEqual(
      [],
    );
    expect(region).toBeEmptyDOMElement();
    expect(region).not.toHaveClass("mt-3");
  });

  it("adds the spacing only once the region has results to show", async () => {
    vi.mocked(platformFetch).mockResolvedValue(cloudResults as never);
    const user = userEvent.setup();
    render(<OfflineSearch enrollments={[enrollment]} />);

    await user.type(searchBox(), "clo{Enter}");

    await screen.findByRole("link", { name: "Cloud networking" });
    expect(screen.getByRole("status", { name: "Search results" })).toHaveClass("mt-3");
  });

  it("draws enrolled result links as persistently underlined token-coloured text", async () => {
    vi.mocked(platformFetch).mockResolvedValue(cloudResults as never);
    const user = userEvent.setup();
    render(<OfflineSearch enrollments={[enrollment]} />);

    await user.type(searchBox(), "clo{Enter}");

    const link = await screen.findByRole("link", { name: "Cloud networking" });
    expect(link).toHaveClass("underline", "text-brand-text");
  });

  it("keeps one live region mounted so loading and results are announced", async () => {
    let resolveSearch: (value: unknown) => void = () => undefined;
    vi.mocked(platformFetch).mockImplementation(
      () =>
        new Promise(resolve => {
          resolveSearch = resolve;
        }) as never,
    );
    const user = userEvent.setup();
    render(<OfflineSearch enrollments={[enrollment]} />);

    const region = screen.getByRole("status", { name: "Search results" });
    expect(region).toBeEmptyDOMElement();

    await user.type(searchBox(), "clo{Enter}");
    expect(screen.getByRole("status", { name: "Search results" })).toBe(region);
    expect(region).toHaveTextContent("Searching…");

    await act(async () => {
      resolveSearch(cloudResults);
    });
    expect(screen.getByRole("status", { name: "Search results" })).toBe(region);
    expect(region).toHaveTextContent("Cloud networking");
    expect(region).not.toHaveTextContent("Searching…");
  });
});
