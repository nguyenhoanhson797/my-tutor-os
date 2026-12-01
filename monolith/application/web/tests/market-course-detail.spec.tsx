import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { MarketCourseDetail } from "@/features/market/MarketCourseDetail";
import { PlatformApiError } from "@/shared/api/platform";
import type { ListingDetail, ListingView } from "@/features/market/types";
import type { SessionView } from "@/shared/contracts/platform";

initI18n("en");

const api = vi.hoisted(() => ({ fetch: vi.fn(), session: vi.fn() }));
vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: api.fetch, loadSession: api.session };
});

// The SessionProvider mock reads this so a test can put a session in.
const sessionState = vi.hoisted(() => ({ session: null as SessionView | null }));
vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({ session: sessionState.session }),
}));

const anonymous = { user: null, tenant: null, memberships: [], csrf_token: "pre-session", permissions: [] };
const signed = {
  user: { id: "user-1", email: "learner@example.test", display_name: "Learner", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  csrf_token: "session-token",
  permissions: [],
};

const listing: ListingView = {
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
  module_count: 1,
  lesson_count: 2,
  assessment_count: 0,
  creator: { id: "creator-1", display_name: "Ada Lovelace", avatar_url: null },
  state: "approved",
  commerce_available: false,
  release_id: "release-1",
  creator_id: "creator-1",
};

const release = {
  id: "release-1",
  course_id: "course-1",
  title: "Linear Algebra",
  description: "Vectors, matrices and linear maps from first principles.",
  release_number: 1,
  modules: [
    {
      id: "m1",
      title: "Vectors",
      position: 1,
      lessons: [
        { id: "lesson-1", title: "What is a vector?", position: 1, blocks: [{ type: "rich_text", data: { markdown: "SECRET_LESSON_BODY" } }] },
        { id: "lesson-2", title: "Vector addition", position: 2, blocks: [] },
      ],
    },
  ],
};

const review = { id: "rv1", rating: 4, text: "Clear and practical", verified_use: true, created_at: "2026-11-01T00:00:00Z" };
const enrollment = { id: "e1", course_id: "course-1", release_id: "release-1", status: "active" };

function serve(options: {
  detail: ListingDetail;
  anonymousDetail?: ListingDetail;
  reviews?: unknown[];
  enrollments?: unknown[];
  detailError?: Error;
  /** Consumed one per detail request; the last entry repeats. */
  detailSequence?: ListingDetail[];
  /** Thrown one per detail request before the sequence is consulted. */
  detailErrors?: Error[];
}) {
  let detailCalls = 0;
  api.fetch.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
    if (init?.method === "POST" && path === "/enrollments") {
      const body = init.body as { release_id: string };
      return { id: "e-new", course_id: "course-1", release_id: body.release_id, status: "active" };
    }
    if (init?.method === "POST" && path.startsWith("/catalog/listings/l1/reviews")) {
      return { id: "review-new", rating: 5, text: "Very clear explanations.", verified_use: true, created_at: "2026-11-01T00:00:00Z" };
    }
    if (init?.method === "POST" && path === "/moderation/reports") {
      return { id: "report-1" };
    }
    if (path === "/catalog/listings/l1") {
      const nextError = options.detailErrors?.shift();
      if (nextError) throw nextError;
      if (options.detailError) throw options.detailError;
      if (options.detailSequence?.length) {
        const index = Math.min(detailCalls, options.detailSequence.length - 1);
        detailCalls += 1;
        return options.detailSequence[index];
      }
      return options.anonymousDetail ?? options.detail;
    }
    if (path.startsWith("/catalog/listings/l1/reviews")) {
      return { items: options.reviews ?? [], next_cursor: null };
    }
    if (path === "/enrollments?limit=100") {
      return { items: options.enrollments ?? [], next_cursor: null };
    }
    throw new Error(`Unexpected request: ${path}`);
  });
}

beforeEach(() => {
  api.fetch.mockReset();
  api.session.mockReset();
  api.session.mockResolvedValue(anonymous);
  sessionState.session = null;
});

afterEach(() => cleanup());

describe("Course detail", () => {
  it("shows metadata and only sign-in guidance to an anonymous visitor, never lesson content", async () => {
    serve({ detail: { listing }, anonymousDetail: { listing } });
    render(<MarketCourseDetail listingId="l1" />);

    expect(await screen.findByRole("heading", { level: 1, name: "Linear Algebra" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ada Lovelace" })).toBeInTheDocument();
    expect(screen.getByText("4.6")).toBeInTheDocument();
    expect(screen.getByText("12 reviews")).toBeInTheDocument();
    expect(screen.getByText("2 lessons")).toBeInTheDocument();
    expect(screen.getAllByText("90 min").length).toBeGreaterThan(0);
    // O2: a visitor never sees a price, not even the word Free.
    expect(screen.queryByText("Free")).toBeNull();
    expect(screen.getByRole("link", { name: "Enroll now" })).toHaveAttribute(
      "href",
      `/signup?next=${encodeURIComponent("/courses/l1")}`,
    );
    expect(screen.getByText("Sign in to view the syllabus.")).toBeInTheDocument();
    expect(screen.getByText("Sign in to read reviews.")).toBeInTheDocument();
    expect(screen.queryByText("SECRET_LESSON_BODY")).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit review" })).toBeNull();
    expect(api.fetch.mock.calls.some(([path]) => String(path).startsWith("/catalog/listings/l1/reviews"))).toBe(false);
    expect(api.fetch.mock.calls.some(([path]) => String(path) === "/enrollments?limit=100")).toBe(false);
  });

  it("shows singular rating copy for one review", async () => {
    serve({ detail: { listing: { ...listing, rating_count: 1 }, release } });
    render(<MarketCourseDetail listingId="l1" />);
    expect(await screen.findByText("1 review")).toBeInTheDocument();
    expect(screen.queryByText("1 reviews")).toBeNull();
  });

  it("gives the rating stars a theme color instead of antd's low-contrast yellow", async () => {
    api.session.mockResolvedValue(signed);
    serve({ detail: { listing, release }, reviews: [], enrollments: [enrollment] });
    const { container } = render(<MarketCourseDetail listingId="l1" />);
    await screen.findByRole("button", { name: "Submit review" });
    const rates = Array.from(container.querySelectorAll<HTMLElement>(".ant-rate"));
    expect(rates.length).toBeGreaterThanOrEqual(2);
    for (const rate of rates) {
      expect(rate.getAttribute("style")).toContain("--color-star");
    }
  });

  it("shows syllabus titles, reviews and the review form to an enrolled learner, never lesson bodies", async () => {
    api.session.mockResolvedValue(signed);
    serve({
      detail: { listing, release },
      reviews: [review],
      enrollments: [enrollment],
    });
    render(<MarketCourseDetail listingId="l1" />);

    await screen.findByRole("heading", { level: 1, name: "Linear Algebra" });
    expect(await screen.findByText("Vectors")).toBeInTheDocument();
    expect(screen.getByText("What is a vector?")).toBeInTheDocument();
    expect(screen.getByText("Vector addition")).toBeInTheDocument();
    expect(screen.queryByText("SECRET_LESSON_BODY")).toBeNull();
    expect(await screen.findByText("Clear and practical")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit review" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Start learning" })).toHaveAttribute(
      "href",
      "/learn/courses/e1",
    );
  });

  it("hides the reviews list and form from a signed-in learner who is not enrolled", async () => {
    api.session.mockResolvedValue(signed);
    serve({ detail: { listing, release }, reviews: [review], enrollments: [] });
    render(<MarketCourseDetail listingId="l1" />);
    await screen.findByRole("heading", { level: 1, name: "Linear Algebra" });
    expect(await screen.findByText("You can review this course after you enroll.")).toBeInTheDocument();
    expect(screen.queryByText("Clear and practical")).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit review" })).toBeNull();
    expect(api.fetch.mock.calls.some(([path]) => String(path).startsWith("/catalog/listings/l1/reviews"))).toBe(false);
  });

  it("enrolls a signed-in learner and then offers Start learning on the new route", async () => {
    api.session.mockResolvedValue(signed);
    serve({ detail: { listing, release } });
    render(<MarketCourseDetail listingId="l1" />);

    await screen.findByRole("heading", { level: 1, name: "Linear Algebra" });
    fireEvent.click(await screen.findByRole("button", { name: "Enroll now" }));
    await waitFor(() =>
      expect(api.fetch).toHaveBeenCalledWith(
        "/enrollments",
        expect.objectContaining({ method: "POST", body: { release_id: "release-1" } }),
      ),
    );
    expect(await screen.findByRole("link", { name: /Start learning/ })).toHaveAttribute(
      "href",
      "/learn/courses/e-new",
    );
  });

  it("submits a review for an enrolled learner and refreshes the header rating", async () => {
    api.session.mockResolvedValue(signed);
    const before: ListingDetail = { listing: { ...listing, rating_avg: 4.6, rating_count: 12 }, release };
    const after: ListingDetail = { listing: { ...listing, rating_avg: 4.8, rating_count: 13 }, release };
    serve({ detail: before, detailSequence: [before, after], reviews: [], enrollments: [enrollment] });
    render(<MarketCourseDetail listingId="l1" />);
    await screen.findByRole("button", { name: "Submit review" });
    expect(screen.getByText("12 reviews")).toBeInTheDocument();
    // The form states the selected value numerically as well as with stars.
    expect(screen.getByText("5 out of 5")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Review"), { target: { value: "Very clear explanations." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit review" }));
    await waitFor(() =>
      expect(api.fetch).toHaveBeenCalledWith(
        "/catalog/listings/l1/reviews",
        expect.objectContaining({ method: "POST", body: expect.objectContaining({ text: "Very clear explanations." }) }),
      ),
    );
    expect(await screen.findByText("13 reviews")).toBeInTheDocument();
    expect(await screen.findByText("4.8")).toBeInTheDocument();
  });

  it("lets a signed-in visitor report the course with a reason", async () => {
    api.session.mockResolvedValue(signed);
    serve({ detail: { listing, release }, reviews: [], enrollments: [] });
    render(<MarketCourseDetail listingId="l1" />);
    await screen.findByText("Report this course");
    fireEvent.click(screen.getByRole("radio", { name: "Copyright" }));
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "This copies another course." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit report" }));
    await waitFor(() =>
      expect(api.fetch).toHaveBeenCalledWith(
        "/moderation/reports",
        expect.objectContaining({
          method: "POST",
          body: { listing_id: "l1", reason: "copyright", description: "This copies another course." },
        }),
      ),
    );
  });

  it("shows an unavailable state when the listing is gone", async () => {
    serve({
      detail: { listing },
      detailError: new PlatformApiError(404, { code: "not_found", message: "Not found", details: {}, request_id: "r" }),
    });
    render(<MarketCourseDetail listingId="l1" />);
    expect(await screen.findByRole("heading", { name: "This course is not available." })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Discover" })).toHaveAttribute("href", "/discover");
  });

  it.each([429, 500])("treats a %i as a retryable outage, not as a missing course", async status => {
    serve({
      detail: { listing, release },
      detailErrors: [
        new PlatformApiError(status, { code: "service_unavailable", message: "Busy", details: {}, request_id: "r" }),
      ],
    });
    render(<MarketCourseDetail listingId="l1" />);
    expect(await screen.findByRole("heading", { name: "This course could not be loaded." })).toBeInTheDocument();
    expect(screen.queryByText("This course is not available.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Linear Algebra" })).toBeInTheDocument();
  });
});

describe("Creator page", () => {
  it("tells a visitor without an account that creator pages live in one, with a working Sign in", async () => {
    const { MarketCreator } = await import("@/features/market/MarketCreator");
    render(<MarketCreator creatorId="creator-1" />);
    expect(
      await screen.findByRole("heading", {
        name: "Creator pages live in an account. Sign in to see them here.",
      }),
    ).toBeInTheDocument();
    expect(api.fetch).not.toHaveBeenCalled();
    const signIn = screen.getByRole("link", { name: "Sign in" });
    expect(signIn).toHaveAttribute("href", "/signin?next=%2Fcreators%2Fcreator-1&connect=1");
  });

  it("shows the same notice for the desktop's signed-in local owner", async () => {
    const { MarketCreator } = await import("@/features/market/MarketCreator");
    sessionState.session = {
      ...signed,
      user: { ...signed.user, email: null, local_owner: true } as unknown as SessionView["user"],
    };
    render(<MarketCreator creatorId="creator-1" />);
    expect(
      await screen.findByRole("heading", {
        name: "Creator pages live in an account. Sign in to see them here.",
      }),
    ).toBeInTheDocument();
    expect(api.fetch).not.toHaveBeenCalled();
  });

  it("lists a creator's public courses for a signed-in visitor", async () => {
    const { MarketCreator } = await import("@/features/market/MarketCreator");
    api.session.mockResolvedValue(signed);
    sessionState.session = signed;
    api.fetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/catalog/creators/creator-1")) {
        return { creator: { id: "creator-1", display_name: "Ada Lovelace" }, items: [listing], next_cursor: null };
      }
      if (path === "/enrollments?limit=100") return { items: [], next_cursor: null };
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<MarketCreator creatorId="creator-1" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Ada Lovelace" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Linear Algebra" })).toBeInTheDocument();
  });

  it("shows a missing state only for a 404", async () => {
    const { MarketCreator } = await import("@/features/market/MarketCreator");
    api.session.mockResolvedValue(signed);
    sessionState.session = signed;
    api.fetch.mockImplementation(async (path: string) => {
      if (path === "/enrollments?limit=100") return { items: [], next_cursor: null };
      throw new PlatformApiError(404, { code: "not_found", message: "Not found", details: {}, request_id: "r" });
    });
    render(<MarketCreator creatorId="creator-1" />);
    expect(await screen.findByRole("heading", { name: "This creator is not available." })).toBeInTheDocument();
  });

  it.each([429, 500])("offers a retry when the creator request fails with %i", async status => {
    const { MarketCreator } = await import("@/features/market/MarketCreator");
    api.session.mockResolvedValue(signed);
    sessionState.session = signed;
    let creatorCalls = 0;
    api.fetch.mockImplementation(async (path: string) => {
      if (path === "/enrollments?limit=100") return { items: [], next_cursor: null };
      if (path.startsWith("/catalog/creators/creator-1")) {
        creatorCalls += 1;
        if (creatorCalls === 1) {
          throw new PlatformApiError(status, { code: "service_unavailable", message: "Busy", details: {}, request_id: "r" });
        }
        return { creator: { id: "creator-1", display_name: "Ada Lovelace" }, items: [], next_cursor: null };
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<MarketCreator creatorId="creator-1" />);
    expect(await screen.findByRole("heading", { name: "This creator could not be loaded." })).toBeInTheDocument();
    expect(screen.queryByText("This creator is not available.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Ada Lovelace" })).toBeInTheDocument();
    expect(screen.getByText("This creator has no public courses yet.")).toBeInTheDocument();
  });
});
