import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { PathCard } from "@/features/market/PathCard";
import { PathDetail } from "@/features/market/PathDetail";
import { PlatformApiError, platformFetch } from "@/features/platform/api";
import type { ListingView } from "@/features/market/types";

initI18n("en");

const sessionMock = vi.hoisted(() => vi.fn());

vi.mock("@/features/platform/api", async importOriginal => ({
  ...(await importOriginal<typeof import("@/features/platform/api")>()),
  platformFetch: vi.fn(),
  loadSession: sessionMock,
}));

const anonymous = { user: null, tenant: null, memberships: [], csrf_token: "pre-session", permissions: [] };
const signed = {
  user: { id: "user-1", email: "learner@example.test", display_name: "Learner", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  csrf_token: "session-token",
  permissions: [],
};

const pathListing: ListingView = {
  id: "pl1",
  kind: "path",
  title: "Data Basics",
  description: "Three courses that build up from spreadsheets to SQL.",
  category: "technology",
  language: "en",
  topic: "Data",
  level: "beginner",
  duration_minutes: 180,
  cover_url: null,
  rating_avg: null,
  rating_count: 0,
  price: "free",
  module_count: 3,
  lesson_count: 12,
  assessment_count: 2,
  creator: { id: "creator-1", display_name: "Ada Lovelace", avatar_url: null },
  state: "approved",
  commerce_available: false,
};

// What `path_detail` serves: readable items carry course data, unreadable ones say so.
const pathDetail = {
  id: "p1",
  title: "Data Basics",
  description: "Three courses that build up from spreadsheets to SQL.",
  topic: "Data",
  level: "beginner",
  visibility: "public",
  revision: 2,
  item_count: 3,
  creator: { id: "creator-1", display_name: "Ada Lovelace" },
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-02T00:00:00Z",
  cover_asset_id: null,
  items: [
    {
      position: 0,
      hidden: true,
    },
    {
      position: 1,
      hidden: false,
      note: "Then learn the query language.",
      course: {
        title: "SQL Intro",
        description: "",
        duration_minutes: 60,
        lesson_count: 5,
        assessment_count: 2,
        listing_id: "cl-2",
      },
    },
    {
      position: 2,
      hidden: false,
      note: null,
      course: {
        title: "Advanced Charts",
        description: "",
        duration_minutes: 80,
        lesson_count: 4,
        assessment_count: 0,
        listing_id: null,
      },
    },
  ],
  hidden_item_count: 1,
  viewer_can_edit: false,
};

function detailResponse(listing: ListingView, path: unknown) {
  return { listing, path };
}

function serve(options: {
  session?: typeof anonymous | typeof signed;
  detail?: unknown;
  detailError?: Error;
  following?: unknown;
  followingError?: Error;
} = {}) {
  sessionMock.mockResolvedValue(options.session ?? anonymous);
  vi.mocked(platformFetch).mockImplementation(async (path: string, init?: { method?: string }) => {
    const url = new URL(path, "http://localhost");
    if (url.pathname === "/catalog/listings/pl1") {
      if (options.detailError) throw options.detailError;
      return options.detail ?? detailResponse(pathListing, pathDetail);
    }
    if (url.pathname === "/paths/following" && !init?.method) {
      if (options.followingError) throw options.followingError;
      return options.following ?? { items: [], next_cursor: null };
    }
    if (url.pathname === "/paths/p1/follow" && init?.method === "POST") {
      return { followed: true, path_id: "p1" };
    }
    if (url.pathname === "/paths/p1/follow" && init?.method === "DELETE") {
      return { followed: false, path_id: "p1" };
    }
    throw new Error(`Unexpected request: ${path}`);
  });
}

beforeEach(() => {
  vi.mocked(platformFetch).mockReset();
  sessionMock.mockReset();
});

afterEach(() => cleanup());

describe("PathCard", () => {
  it("reads as a learning path with course counts and links to the path page", () => {
    render(<PathCard listing={pathListing} />);
    const card = screen.getByRole("article");
    expect(within(card).getByText("Learning path")).toBeInTheDocument();
    expect(within(card).getByText("Data Basics")).toBeInTheDocument();
    expect(within(card).getByText("3 courses")).toBeInTheDocument();
    expect(within(card).getByText("12 lessons")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Data Basics" })).toHaveAttribute("href", "/paths/pl1");
    expect(within(card).getByRole("link", { name: "View path" })).toHaveAttribute("href", "/paths/pl1");
  });

  it("does not offer an enroll action, because paths are followed, not enrolled", () => {
    render(<PathCard listing={pathListing} />);
    expect(screen.queryByText("Enroll now")).toBeNull();
    expect(screen.queryByText("Start learning")).toBeNull();
  });
});

describe("PathDetail", () => {
  it("lists the courses in order with a hidden marker that leaks nothing", async () => {
    serve();
    render(<PathDetail listingId="pl1" />);
    expect(await screen.findByRole("heading", { name: "Data Basics" })).toBeInTheDocument();
    expect(screen.getByText("SQL Intro")).toBeInTheDocument();
    expect(screen.getByText("Then learn the query language.")).toBeInTheDocument();
    const sql = screen.getByText("SQL Intro").closest("li");
    const charts = screen.getByText("Advanced Charts").closest("li");
    expect((sql?.compareDocumentPosition(charts as Node) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The hidden item says so without title, note or identifier.
    expect(screen.getByText("A course in this path is not available to you.")).toBeInTheDocument();
    expect(screen.queryByText(/secret/i)).toBeNull();
    expect(screen.getByText("1 course in this path is not available to you.", { selector: "p" })).toBeInTheDocument();
    // A readable step links to its course listing; a step without one stays text.
    expect(screen.getByRole("link", { name: "SQL Intro" })).toHaveAttribute("href", "/courses/cl-2");
    expect(screen.queryByRole("link", { name: "Advanced Charts" })).toBeNull();
  });

  it("sends an anonymous follow to sign-up and returns to the path", async () => {
    serve({ session: anonymous });
    render(<PathDetail listingId="pl1" />);
    const follow = await screen.findByRole("link", { name: "Sign up to follow" });
    expect(follow).toHaveAttribute("href", `/signup?next=${encodeURIComponent("/paths/pl1")}`);
  });

  it("shows the backend follow state for a followed path", async () => {
    serve({
      session: signed,
      following: {
        items: [{ path: { id: "p1", title: "Data Basics" }, progress: { courses_done: 0, courses_total: 3, percent: 0 } }],
        next_cursor: null,
      },
    });
    render(<PathDetail listingId="pl1" />);
    expect(await screen.findByRole("button", { name: "Following" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Follow$/ })).toBeNull();
  });

  it("follows an unfollowed path and reflects the backend answer", async () => {
    serve({ session: signed, following: { items: [], next_cursor: null } });
    render(<PathDetail listingId="pl1" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Follow$/ }));
    await waitFor(() =>
      expect(platformFetch).toHaveBeenCalledWith(
        "/paths/p1/follow",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    expect(await screen.findByRole("button", { name: "Following" })).toBeInTheDocument();
  });

  it("unfollows a followed path through the confirm dialog", async () => {
    serve({
      session: signed,
      following: {
        items: [{ path: { id: "p1", title: "Data Basics" }, progress: { courses_done: 1, courses_total: 3, percent: 33.33 } }],
        next_cursor: null,
      },
    });
    render(<PathDetail listingId="pl1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Following" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop following" }));
    await waitFor(() =>
      expect(platformFetch).toHaveBeenCalledWith(
        "/paths/p1/follow",
        expect.objectContaining({ method: "DELETE" }),
      ),
    );
    expect(await screen.findByRole("button", { name: /^Follow$/ })).toBeInTheDocument();
  });

  it("does not guess the follow state when the follow list cannot be loaded", async () => {
    serve({
      session: signed,
      followingError: new PlatformApiError(503, {
        code: "service_unavailable",
        message: "Followed paths are temporarily unavailable.",
        details: {},
        request_id: "r",
      }),
    });
    render(<PathDetail listingId="pl1" />);
    expect(await screen.findByText("Could not tell whether you follow this path.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Follow$/ })).toBeDisabled();
  });

  it("distinguishes a missing path from a transient failure", async () => {
    serve({
      detailError: new PlatformApiError(404, { code: "not_found", message: "Not found", details: {}, request_id: "r" }),
    });
    render(<PathDetail listingId="pl1" />);
    expect(await screen.findByText("This path is not available.")).toBeInTheDocument();

    cleanup();
    serve({
      detailError: new PlatformApiError(503, {
        code: "service_unavailable",
        message: "down",
        details: {},
        request_id: "r",
      }),
    });
    render(<PathDetail listingId="pl1" />);
    expect(await screen.findByText("This path could not be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("says so when the listing is not a learning path", async () => {
    serve({
      detail: {
        listing: { ...pathListing, kind: "course", release_id: "r9" },
      },
    });
    render(<PathDetail listingId="pl1" />);
    expect(await screen.findByText("This listing is not a learning path.")).toBeInTheDocument();
  });
});
