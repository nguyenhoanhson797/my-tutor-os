import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { FollowedPaths } from "@/features/learning-path/FollowedPaths";
import { PlatformApiError, platformFetch } from "@/features/platform/api";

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

// Shape served by `paths/service.following` — a path summary plus derived progress.
const following = {
  items: [
    {
      path: {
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
      },
      progress: { courses_done: 2, courses_total: 3, percent: 66.67 },
    },
    {
      path: {
        id: "p2",
        title: "Statistics Starter",
        description: "From averages to distributions.",
        topic: "Mathematics",
        level: "beginner",
        visibility: "public",
        revision: 1,
        item_count: 4,
        creator: { id: "creator-2", display_name: "Grace Hopper" },
        created_at: "2026-11-01T00:00:00Z",
        updated_at: "2026-11-01T00:00:00Z",
      },
      progress: { courses_done: 0, courses_total: 4, percent: 0 },
    },
  ],
  next_cursor: null,
};

// Only p1 has an approved path listing; p2 stays unlinked because no listing exists.
const pathListings = {
  items: [
    {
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
      release_id: null,
      path_id: "p1",
      creator_id: "creator-1",
    },
  ],
  next_cursor: null,
};

function serve(options: { session?: typeof anonymous | typeof signed; following?: unknown; error?: Error } = {}) {
  sessionMock.mockResolvedValue(options.session ?? signed);
  vi.mocked(platformFetch).mockImplementation(async (path: string) => {
    const url = new URL(path, "http://localhost");
    if (url.pathname === "/paths/following") {
      if (options.error) throw options.error;
      return options.following ?? following;
    }
    if (url.pathname === "/catalog/listings" && url.searchParams.get("kind") === "path") {
      return pathListings;
    }
    throw new Error(`Unexpected request: ${path}`);
  });
}

beforeEach(() => {
  vi.mocked(platformFetch).mockReset();
  sessionMock.mockReset();
});

afterEach(() => cleanup());

describe("FollowedPaths", () => {
  it("shows each followed path with its progress from the backend", async () => {
    serve();
    render(<FollowedPaths />);
    expect(await screen.findByRole("heading", { name: "Data Basics" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Statistics Starter" })).toBeInTheDocument();
    expect(screen.getByText("2 of 3 courses")).toBeInTheDocument();
    expect(screen.getByText("0 of 4 courses")).toBeInTheDocument();
    // The percent comes from the backend answer, rounded for display only.
    expect(screen.getByText("67% complete")).toBeInTheDocument();
    expect(screen.getByText("0% complete")).toBeInTheDocument();
    expect(screen.getAllByRole("progressbar")).toHaveLength(2);
  });

  it("links a followed path to its marketplace listing and leaves unlisted paths unlinked", async () => {
    // The follow answer carries the path id only, so the link is resolved through
    // the path listings; a path without a listing must not get a guessed URL.
    serve();
    render(<FollowedPaths />);
    const linked = await screen.findByRole("link", { name: "Data Basics" });
    expect(linked).toHaveAttribute("href", "/paths/pl1");
    expect(screen.getByText("Statistics Starter").closest("a")).toBeNull();
  });

  it("shows an empty state that leads to the Discover type filter", async () => {
    serve({ following: { items: [], next_cursor: null } });
    render(<FollowedPaths />);
    expect(await screen.findByText("You are not following any learning paths yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse learning paths" })).toHaveAttribute(
      "href",
      "/discover?kind=path",
    );
  });

  it("asks anonymous visitors to sign in and come back", async () => {
    serve({ session: anonymous });
    render(<FollowedPaths />);
    expect(
      await screen.findByText("Sign in to see the learning paths you follow."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      `/signin?next=${encodeURIComponent("/learn/paths")}`,
    );
    expect(screen.queryByText("Data Basics")).toBeNull();
  });

  it("surfaces a failure with a retry that requests the list again", async () => {
    // The first read fails; the retry reaches a working backend.
    let failures = 0;
    sessionMock.mockResolvedValue(signed);
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      const url = new URL(path, "http://localhost");
      if (url.pathname === "/paths/following") {
        if (failures === 0) {
          failures += 1;
          throw new PlatformApiError(503, {
            code: "service_unavailable",
            message: "Followed paths are temporarily unavailable.",
            details: {},
            request_id: "r",
          });
        }
        return following;
      }
      if (url.pathname === "/catalog/listings" && url.searchParams.get("kind") === "path") {
        return pathListings;
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<FollowedPaths />);
    expect(await screen.findByText("Followed paths are temporarily unavailable.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Data Basics" })).toBeNull();

    const before = vi.mocked(platformFetch).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(vi.mocked(platformFetch).mock.calls.length).toBeGreaterThan(before));
    expect(await screen.findByRole("heading", { name: "Data Basics" })).toBeInTheDocument();
  });

  it("falls back to a plain message when the failure is not a platform error", async () => {
    serve({ error: new Error("offline") });
    render(<FollowedPaths />);
    expect(await screen.findByText("Your followed paths could not be loaded.")).toBeInTheDocument();
  });

  it("shows a loading state before the answer arrives", async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    sessionMock.mockResolvedValue(signed);
    vi.mocked(platformFetch).mockImplementation(
      () =>
        new Promise(resolve_ => {
          resolvers.push(resolve_);
        }),
    );
    render(<FollowedPaths />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    // The panel requests the follow list and the path listings once signed in.
    await waitFor(() => expect(resolvers.length).toBeGreaterThanOrEqual(2));
    for (const resolve of resolvers) resolve({ items: [], next_cursor: null });
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(await screen.findByText("You are not following any learning paths yet.")).toBeInTheDocument();
  });

  it("shows no percentage for a path that has no courses", async () => {
    serve({
      following: {
        items: [
          {
            path: { ...following.items[0].path, id: "p3", title: "Empty Path", item_count: 0 },
            progress: { courses_done: 0, courses_total: 0, percent: 0 },
          },
        ],
        next_cursor: null,
      },
    });
    render(<FollowedPaths />);
    const zeroRow = (await screen.findByText("0 of 0 courses")).closest("li") as HTMLElement;
    expect(within(zeroRow).queryByText(/complete/)).toBeNull();
    expect(within(zeroRow).queryByRole("progressbar")).toBeNull();
  });

  it("loads more pages through the backend cursor", async () => {
    sessionMock.mockResolvedValue(signed);
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      const url = new URL(path, "http://localhost");
      if (url.pathname === "/paths/following") {
        if (!url.searchParams.get("cursor")) {
          return {
            items: [{ path: following.items[0].path, progress: following.items[0].progress }],
            next_cursor: "page-2",
          };
        }
        return {
          items: [{ path: following.items[1].path, progress: following.items[1].progress }],
          next_cursor: null,
        };
      }
      if (url.pathname === "/catalog/listings" && url.searchParams.get("kind") === "path") {
        return pathListings;
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<FollowedPaths />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Statistics Starter")).toBeInTheDocument();
    const cursors = vi
      .mocked(platformFetch)
      .mock.calls.map(([path]) => new URL(String(path), "http://localhost"))
      .filter(url => url.pathname === "/paths/following")
      .map(url => url.searchParams.get("cursor"));
    expect(cursors).toEqual([null, "page-2"]);
  });
});
