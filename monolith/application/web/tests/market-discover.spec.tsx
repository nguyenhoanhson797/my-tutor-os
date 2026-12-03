import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { MarketDiscover } from "@/features/market/MarketDiscover";
import { PlatformApiError } from "@/shared/api/platform";
import type { ListingView } from "@/features/market/types";

initI18n("en");

const nav = vi.hoisted(() => ({
  params: new URLSearchParams(),
  pathname: "/discover",
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => nav.params,
  usePathname: () => nav.pathname,
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
}));

const api = vi.hoisted(() => ({ fetch: vi.fn(), session: vi.fn() }));
vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: api.fetch, loadSession: api.session };
});

const anonymous = { user: null, tenant: null, memberships: [], csrf_token: "pre-session", permissions: [] };
const signed = {
  user: { id: "user-1", email: "learner@example.test", display_name: "Learner", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  csrf_token: "session-token",
  permissions: [],
};

const course: ListingView = {
  id: "l1",
  title: "Linear Algebra",
  description: "Vectors, matrices and linear maps from first principles.",
  category: "mathematics",
  language: "en",
  topic: "Mathematics",
  level: "beginner",
  duration_minutes: 90,
  cover_url: null,
  rating_avg: 4.6,
  rating_count: 12,
  price: "free",
  module_count: 2,
  lesson_count: 5,
  assessment_count: 1,
  creator: { id: "creator-1", display_name: "Ada Lovelace", avatar_url: null },
  state: "approved",
  commerce_available: false,
};

const enrollment = { id: "enrollment-1", course_id: "course-1", release_id: "release-1", status: "active" };

type Snapshot = { items: ListingView[]; next_cursor: string | null };

function serve(
  listings: Snapshot,
  options: {
    enrollments?: unknown[];
    enrollmentsError?: Error;
    recently?: ListingView[];
    /** `GET /catalog/featured`; an operator's curation. Empty by default. */
    featured?: ListingView[];
    /** Make the featured read fail, to prove the buildFeatured fallback still holds the hero. */
    featuredError?: Error;
    /** `GET /catalog/collections`; empty by default. */
    collections?: { id: string; slug: string; title: string }[];
  } = {},
) {
  api.fetch.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
    const url = new URL(path, "http://localhost");
    if (url.pathname === "/enrollments" && init?.method === "POST") {
      const body = init.body as { release_id: string };
      return { id: "enrollment-new", course_id: "course-1", release_id: body.release_id, status: "active" };
    }
    if (url.pathname === "/enrollments") {
      if (options.enrollmentsError) throw options.enrollmentsError;
      return { items: options.enrollments ?? [], next_cursor: null };
    }
    if (url.pathname === "/catalog/featured") {
      if (options.featuredError) throw options.featuredError;
      return {
        items: (options.featured ?? []).map((listing, position) => ({ position, listing })),
        next_cursor: null,
      };
    }
    if (url.pathname === "/catalog/collections") {
      return { items: options.collections ?? [], next_cursor: null };
    }
    if (url.pathname === "/catalog/listings") {
      if (url.searchParams.get("sort") === "newest" && url.searchParams.get("limit") === "4") {
        return { items: options.recently ?? [], next_cursor: null };
      }
      return listings;
    }
    throw new Error(`Unexpected request: ${path}`);
  });
}

function lastRequest(pathname: string) {
  const call = api.fetch.mock.calls.filter(([path]) => String(path).startsWith(pathname)).at(-1);
  return new URL(String(call?.[0]), "http://localhost");
}

function cardFor(title: string) {
  return screen.findAllByRole("heading", { name: title }).then(headings => {
    const heading = headings.find(candidate => candidate.closest("article"));
    if (!heading) throw new Error(`No catalog card titled ${title}`);
    return heading.closest("article") as HTMLElement;
  });
}

beforeEach(() => {
  nav.params = new URLSearchParams();
  nav.replace.mockReset();
  nav.push.mockReset();
  api.fetch.mockReset();
  api.session.mockReset();
  api.session.mockResolvedValue(anonymous);
});

afterEach(() => cleanup());

describe("Discover home", () => {
  it("renders the card fields the catalog provides, and never a price", async () => {
    serve({ items: [course], next_cursor: null });
    const { container } = render(<MarketDiscover />);
    const card = await cardFor("Linear Algebra");
    expect(card).not.toBeNull();
    expect(within(card).getByText("Popular")).toBeInTheDocument();
    expect(within(card).getByText("Ada Lovelace")).toBeInTheDocument();
    expect(within(card).getByText("4.6")).toBeInTheDocument();
    expect(within(card).getByText("2 modules")).toBeInTheDocument();
    expect(within(card).getByText("5 lessons")).toBeInTheDocument();
    expect(within(card).getByText("90 min")).toBeInTheDocument();
    // O2: a visitor never sees a price, not even the word Free.
    expect(within(card).queryByText("Free")).toBeNull();
    // cover_url is null until Task 0.4 lands; the generated art never pretends to be a photo.
    expect(container.querySelector("img")).toBeNull();
    expect(within(card).getByRole("img", { name: "Course cover: Linear Algebra" })).toBeInTheDocument();
    expect(lastRequest("/catalog/listings").searchParams.get("sort")).toBe("popular");
  });

  it("sets the featured hero copy in the hero text roles, on the hero gradient", async () => {
    serve({ items: [course], next_cursor: null });
    render(<MarketDiscover />);
    const hero = await screen.findByRole("region", { name: "Featured course" });
    expect(hero).toHaveClass("bg-gradient-hero");
    expect(within(hero).getByRole("heading", { name: "Linear Algebra" })).toHaveClass("text-hero-foreground");
    expect(within(hero).getByText("Vectors, matrices and linear maps from first principles.")).toHaveClass(
      "text-hero-muted-foreground",
    );
    // Meta items inherit their colour from the meta row, so check the nearest coloured ancestor.
    expect(within(hero).getByText("2 modules").closest(".text-hero-muted-foreground")).not.toBeNull();
    expect(within(hero).getByText("4.6").closest(".text-hero-foreground")).not.toBeNull();
    expect(hero.querySelector("p.text-hero-accent")).not.toBeNull();
    // The hero never carries the page text roles, which are gated on canvas and card only.
    expect(hero.querySelector(".text-brand-text, .text-muted-foreground")).toBeNull();
  });

  it("gives the featured hero a minimum height, so the CTA row grows instead of being clipped", async () => {
    serve({ items: [course], next_cursor: null });
    render(<MarketDiscover />);
    const hero = await screen.findByRole("region", { name: "Featured course" });
    const grid = hero.querySelector(".grid");
    expect(grid).toHaveClass("md:min-h-carousel-md");
    expect(grid).not.toHaveClass("md:h-carousel-md");
  });

  it("uses singular nouns for one lesson and one review", async () => {
    serve({ items: [{ ...course, lesson_count: 1, module_count: 1, rating_count: 1 }], next_cursor: null });
    render(<MarketDiscover />);
    const card = await cardFor("Linear Algebra");
    expect(within(card).getByText("1 module")).toBeInTheDocument();
    expect(within(card).getByText("1 lesson")).toBeInTheDocument();
    expect(within(card).getByText("(1 review)")).toBeInTheDocument();
    expect(within(card).queryByText("1 lessons")).toBeNull();
    expect(within(card).queryByText("(1 reviews)")).toBeNull();
  });

  it("sends an anonymous Enroll to sign-up and returns to the course", async () => {
    serve({ items: [course], next_cursor: null });
    render(<MarketDiscover />);
    const card = await cardFor("Linear Algebra");
    expect(within(card).getByRole("link", { name: "Enroll now" })).toHaveAttribute(
      "href",
      `/signup?next=${encodeURIComponent("/courses/l1")}`,
    );
  });

  it("offers Start learning for an enrolled course", async () => {
    api.session.mockResolvedValue(signed);
    serve(
      { items: [{ ...course, release_id: "release-1" }], next_cursor: null },
      { enrollments: [enrollment] },
    );
    render(<MarketDiscover />);
    const card = await cardFor("Linear Algebra");
    expect(await within(card).findByRole("link", { name: "Start learning" })).toHaveAttribute(
      "href",
      "/learn/courses/enrollment-1",
    );
    expect(within(card).queryByText("Enroll now")).toBeNull();
  });

  it("posts the enrollment for a signed-in learner and then shows Start learning", async () => {
    api.session.mockResolvedValue(signed);
    serve({ items: [{ ...course, release_id: "release-1" }], next_cursor: null });
    render(<MarketDiscover />);
    const card = await cardFor("Linear Algebra");
    fireEvent.click(await within(card).findByRole("button", { name: "Enroll now" }));
    await waitFor(() =>
      expect(api.fetch).toHaveBeenCalledWith(
        "/enrollments",
        expect.objectContaining({ method: "POST", body: { release_id: "release-1" } }),
      ),
    );
    expect(await within(card).findByRole("link", { name: /Start learning/ })).toHaveAttribute(
      "href",
      "/learn/courses/enrollment-new",
    );
  });

  it("keeps a signed-in learner signed in when the enrollment list fails, and offers a retry", async () => {
    api.session.mockResolvedValue(signed);
    serve(
      { items: [{ ...course, release_id: "release-1" }], next_cursor: null },
      {
        enrollmentsError: new PlatformApiError(503, {
          code: "service_unavailable",
          message: "Enrollments are temporarily unavailable.",
          details: {},
          request_id: "r",
        }),
      },
    );
    render(<MarketDiscover />);
    const card = await cardFor("Linear Algebra");
    expect(within(card).getByRole("button", { name: "Enroll now" })).toBeInTheDocument();
    expect(within(card).queryByRole("link", { name: "Enroll now" })).toBeNull();
    expect(await screen.findByText("Enrollments are temporarily unavailable.")).toBeInTheDocument();

    const before = api.fetch.mock.calls.filter(([path]) => String(path) === "/enrollments?limit=100").length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(api.fetch.mock.calls.filter(([path]) => String(path) === "/enrollments?limit=100").length).toBe(before + 1),
    );
  });

  it("lays out cards by width: one full-width card at 390, two beside the rail at 1440, never a thumbnail column", async () => {
    serve({ items: [course], next_cursor: null });
    render(<MarketDiscover />);
    await cardFor("Linear Algebra");
    const grid = screen.getByRole("region", { name: "Courses" });
    // An 18 rem minimum track: the sidebar and the rail decide how many fit, so 1440 px gets two cards, not three.
    expect(grid.className).toContain("grid-cols-course-cards");
    expect(grid.className).not.toContain("market:grid-cols-3");
    expect(grid.className).not.toContain("3xl:grid-cols-4");
  });

  it("orders the course grid before the filter sidebar below lg", async () => {
    serve({ items: [course], next_cursor: null });
    render(<MarketDiscover />);
    await cardFor("Linear Algebra");
    // Below lg the desktop rail is hidden and Filters opens in a drawer, so a
    // learner never scrolls past a full viewport of filter controls.
    const filters = screen.getByRole("complementary", { name: "Filters" });
    expect(filters.className).toContain("hidden");
    expect(filters.className).toContain("lg:block");
    expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument();
  });

  it("writes each filter to the URL query", async () => {
    serve({ items: [course], next_cursor: null });
    render(<MarketDiscover />);
    await cardFor("Linear Algebra");

    const user = userEvent.setup();
    await user.click(screen.getByRole("checkbox", { name: "Mathematics" }));
    await waitFor(() =>
      expect(nav.replace).toHaveBeenLastCalledWith("/discover?topic%5B%5D=Mathematics", expect.anything()),
    );

    await user.click(screen.getByRole("checkbox", { name: "Beginner" }));
    await waitFor(() =>
      expect(nav.replace).toHaveBeenLastCalledWith("/discover?level%5B%5D=beginner", expect.anything()),
    );

    await user.click(screen.getByRole("checkbox", { name: "4.5 and up" }));
    await waitFor(() => expect(nav.replace).toHaveBeenLastCalledWith("/discover?min_rating=4.5", expect.anything()));
  });

  it("labels every filter group and keeps duration single-select", async () => {
    serve({ items: [course], next_cursor: null });
    const view = render(<MarketDiscover />);
    await cardFor("Linear Algebra");

    for (const name of ["Topic", "Level", "Duration", "Price", "Rating"]) {
      expect(screen.getByRole("group", { name })).toBeInTheDocument();
    }
    // One control per bucket: the catalog takes a single `duration` value.
    expect(
      within(screen.getByRole("group", { name: "Duration" }))
        .getAllByRole("radio")
        .map(radio => (radio as HTMLInputElement).value),
    ).toEqual(["", "lt60", "60to180", "180to360", "gt360"]);

    fireEvent.click(screen.getByRole("radio", { name: "1–3 hours" }));
    await waitFor(() => expect(nav.replace).toHaveBeenLastCalledWith("/discover?duration=60to180", expect.anything()));

    // Follow the URL round trip so the controlled group sees the new value.
    nav.params = new URLSearchParams("duration=60to180");
    view.rerender(<MarketDiscover />);
    fireEvent.click(screen.getByRole("radio", { name: "6+ hours" }));
    await waitFor(() => expect(nav.replace).toHaveBeenLastCalledWith("/discover?duration=gt360", expect.anything()));

    nav.params = new URLSearchParams("duration=gt360");
    view.rerender(<MarketDiscover />);
    fireEvent.click(screen.getByRole("radio", { name: "Any duration" }));
    await waitFor(() => expect(nav.replace).toHaveBeenLastCalledWith("/discover", expect.anything()));
  });

  it("requests the catalog with the filters in the URL and shows only matching results", async () => {
    nav.params = new URLSearchParams("topic[]=Mathematics&level[]=beginner&duration=60to180&min_rating=4.5&sort=rating");
    serve({ items: [course], next_cursor: null });
    render(<MarketDiscover />);
    await cardFor("Linear Algebra");
    const request = lastRequest("/catalog/listings");
    expect(request.searchParams.getAll("topic[]")).toEqual(["Mathematics"]);
    expect(request.searchParams.getAll("level[]")).toEqual(["beginner"]);
    expect(request.searchParams.get("duration")).toBe("60to180");
    expect(request.searchParams.get("min_rating")).toBe("4.5");
    expect(request.searchParams.get("sort")).toBe("rating");
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });

  it("changes the sort order through the URL", async () => {
    serve({ items: [course], next_cursor: null });
    render(<MarketDiscover />);
    await cardFor("Linear Algebra");
    fireEvent.change(screen.getByRole("combobox", { name: "Sort courses" }), {
      target: { value: "rating" },
    });
    await waitFor(() => expect(nav.replace).toHaveBeenLastCalledWith("/discover?sort=rating", expect.anything()));
  });

  it("shows an empty result state with a reset action when a filter is active", async () => {
    nav.params = new URLSearchParams("topic[]=Chemistry");
    serve({ items: [], next_cursor: null });
    render(<MarketDiscover />);
    expect(await screen.findByText("No courses match these filters.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    await waitFor(() => expect(nav.replace).toHaveBeenLastCalledWith("/discover", expect.anything()));
  });

  it("does not offer Reset filters when nothing is filtered", async () => {
    serve({ items: [], next_cursor: null });
    render(<MarketDiscover />);
    // An empty catalog with nothing filtered gets its own page-level empty state.
    expect(await screen.findByText("No courses are available yet.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset filters" })).toBeNull();
  });

  it("states the one-page catalog cap instead of rendering a dead Load more button", async () => {
    const many = Array.from({ length: 24 }, (_, index) => ({
      ...course,
      id: `l${index}`,
      title: `Course ${index}`,
      rating_avg: null,
      rating_count: 0,
    }));
    serve({ items: many, next_cursor: null });
    render(<MarketDiscover />);
    expect(await screen.findByText(/Showing the first 24 courses/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more courses" })).toBeNull();
  });

  it("does not spend the page on empty featured, curated and organization panels", async () => {
    serve({ items: [course], next_cursor: null });
    render(<MarketDiscover />);
    expect(await screen.findByRole("heading", { name: "Explore courses" })).toBeInTheDocument();
    expect(screen.queryByText("Featured courses are coming soon.")).toBeNull();
    expect(screen.queryByText("Curated collections are not available yet.")).toBeNull();
    expect(screen.queryByText("Organization profiles are not available yet.")).toBeNull();
    expect(screen.getByRole("link", { name: "Start creating" })).toBeInTheDocument();
    expect(screen.queryByText(/Bestseller/)).toBeNull();
  });

  it("lists recently added courses from the catalog", async () => {
    serve({ items: [course], next_cursor: null }, { recently: [{ ...course, id: "l2", title: "Fresh Course", rating_count: 0 }] });
    render(<MarketDiscover />);
    const heading = await screen.findByRole("heading", { name: "Fresh Course" });
    expect(heading).toBeInTheDocument();
    expect(screen.getByText("Recently added")).toBeInTheDocument();
  });
});

describe("Discover hero: operator curation", () => {
  const curated = { ...course, id: "curated-1", title: "Operator Pick", rating_count: 0, rating_avg: null };
  const betterRated = { ...course, id: "popular-1", title: "Most Reviewed", rating_count: 99, rating_avg: 4.9 };

  it("uses GET /catalog/featured for the hero, in the operator's order", async () => {
    // The catalog's own best-reviewed course is "Most Reviewed"; curation picks "Operator Pick".
    // The hero must be the operator's choice, not the browser's ranking (item 2).
    serve({ items: [betterRated], next_cursor: null }, { featured: [curated] });
    render(<MarketDiscover />);
    const hero = await screen.findByRole("region", { name: "Featured course" });
    expect(within(hero).getByRole("heading", { name: "Operator Pick" })).toBeInTheDocument();
    expect(within(hero).queryByRole("heading", { name: "Most Reviewed" })).toBeNull();
    expect(lastRequest("/catalog/featured")).toBeTruthy();
  });

  it("keeps more than one curated course in the order the endpoint returns", async () => {
    serve({ items: [], next_cursor: null }, { featured: [curated, betterRated] });
    render(<MarketDiscover />);
    const hero = await screen.findByRole("region", { name: "Featured course" });
    // The first curated entry is the one shown; the operator's order decides, not ratings.
    expect(within(hero).getByRole("heading", { name: "Operator Pick" })).toBeInTheDocument();
    expect(within(hero).getByRole("button", { name: "Next featured course" })).toBeInTheDocument();
  });

  it("falls back to buildFeatured when the featured endpoint returns nothing", async () => {
    serve({ items: [betterRated], next_cursor: null }, { featured: [] });
    render(<MarketDiscover />);
    const hero = await screen.findByRole("region", { name: "Featured course" });
    expect(within(hero).getByRole("heading", { name: "Most Reviewed" })).toBeInTheDocument();
  });

  it("falls back to buildFeatured when the featured endpoint fails", async () => {
    serve(
      { items: [betterRated], next_cursor: null },
      { featuredError: new Error("featured unavailable") },
    );
    render(<MarketDiscover />);
    const hero = await screen.findByRole("region", { name: "Featured course" });
    expect(within(hero).getByRole("heading", { name: "Most Reviewed" })).toBeInTheDocument();
  });

  it("shows published collections as links to their pages, and nothing when there are none", async () => {
    serve({ items: [course], next_cursor: null });
    const first = render(<MarketDiscover />);
    await cardFor("Linear Algebra");
    expect(screen.queryByRole("heading", { name: "Curated collections" })).toBeNull();
    first.unmount();

    serve(
      { items: [course], next_cursor: null },
      { collections: [{ id: "c1", slug: "back-to-school", title: "Back to School" }] },
    );
    render(<MarketDiscover />);
    expect(await screen.findByRole("heading", { name: "Curated collections" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to School" })).toHaveAttribute(
      "href",
      "/collections/back-to-school",
    );
  });
});
