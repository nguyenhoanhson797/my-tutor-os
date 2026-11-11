import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FollowedPaths } from "@/features/learning-path/FollowedPaths";
import { LearningPathPage } from "@/features/learning-path/LearningPathPage";
import { platformFetch } from "@/features/platform/api";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

const sessionMock = vi.hoisted(() => vi.fn());
const ui = vi.hoisted(() => ({ context: null as unknown }));

vi.mock("@/features/platform/ui-context", () => ({
  useUiContext: () => ({ context: ui.context, loading: false, error: null, refresh: vi.fn() }),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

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

const followedPage = {
  items: [
    {
      path: {
        id: "p1",
        title: "Data Basics",
        description: "A starter path.",
        topic: "Data",
        level: "beginner",
        visibility: "public",
        revision: 2,
        item_count: 3,
        creator: { id: "creator-1", display_name: "Ada" },
        created_at: "2026-11-01T00:00:00Z",
        updated_at: "2026-11-02T00:00:00Z",
      },
      progress: { courses_done: 1, courses_total: 3, percent: 33.33 },
    },
    {
      path: {
        id: "p2",
        title: "Private Notes Path",
        description: "",
        topic: "",
        level: "beginner",
        visibility: "private",
        revision: 1,
        item_count: 0,
        creator: { id: "user-1", display_name: "Learner" },
        created_at: "2026-11-01T00:00:00Z",
        updated_at: "2026-11-01T00:00:00Z",
      },
      progress: { courses_done: 0, courses_total: 0, percent: 0 },
    },
  ],
  next_cursor: null,
};

const pathListings = {
  items: [
    {
      id: "pl1",
      kind: "path",
      title: "Data Basics",
      description: "A starter path.",
      category: "technology",
      language: "en",
      topic: "Data",
      level: "beginner",
      duration_minutes: 100,
      cover_url: null,
      rating_avg: null,
      rating_count: 0,
      price: "free",
      module_count: 3,
      lesson_count: 9,
      assessment_count: 1,
      creator: { id: "creator-1", display_name: "Ada", avatar_url: null },
      state: "approved",
      commerce_available: false,
      release_id: null,
      path_id: "p1",
      creator_id: "creator-1",
    },
  ],
  next_cursor: null,
};

const authoredPage = {
  items: [
    { ...followedPage.items[1].path },
    {
      ...followedPage.items[1].path,
      id: "p9",
      title: "My Created Path",
      description: "Ordered for my team.",
      visibility: "unlisted",
      item_count: 2,
    },
  ],
  next_cursor: null,
};

function serve(options: {
  session?: typeof anonymous | typeof signed;
  following?: unknown;
  followingError?: Error;
  authored?: unknown;
} = {}) {
  sessionMock.mockResolvedValue(options.session ?? signed);
  vi.mocked(platformFetch).mockImplementation(async (path: string) => {
    const url = new URL(path, "http://localhost");
    if (url.pathname === "/paths/following") {
      if (options.followingError) throw options.followingError;
      return options.following ?? followedPage;
    }
    if (url.pathname === "/catalog/listings" && url.searchParams.get("kind") === "path") {
      return pathListings;
    }
    if (url.pathname === "/paths") return options.authored ?? { items: [], next_cursor: null };
    if (url.pathname === "/catalog/my-listings") return { items: [], next_cursor: null };
    if (url.pathname === "/goals") return { items: [], next_cursor: null };
    if (url.pathname === "/mastery/topics") return [];
    throw new Error(`Unexpected request: ${path}`);
  });
}

beforeEach(() => {
  vi.mocked(platformFetch).mockReset();
  sessionMock.mockReset();
  ui.context = null;
});

afterEach(() => {
  cleanup();
});

describe("FollowedPaths", () => {
  it("lists followed paths with the backend progress and links to the marketplace page", async () => {
    serve();
    render(<FollowedPaths />);
    expect(await screen.findByText("Data Basics")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Data Basics" });
    expect(link).toHaveAttribute("href", "/paths/pl1");
    expect(screen.getByText("1 of 3 courses")).toBeInTheDocument();
    expect(screen.getByText("33% complete")).toBeInTheDocument();
  });

  it("renders honest zero progress for a path with no courses", async () => {
    serve();
    render(<FollowedPaths />);
    const zeroRow = (await screen.findByText("0 of 0 courses")).closest("li") as HTMLElement;
    // No fabricated percentage: an empty path never claims progress.
    expect(within(zeroRow).queryByText(/complete/)).toBeNull();
    // The path that has progress still shows its real percent.
    expect(screen.getByText("33% complete")).toBeInTheDocument();
  });

  it("keeps a followed path without a marketplace listing unlinked", async () => {
    serve();
    render(<FollowedPaths />);
    const unlinked = await screen.findByText("Private Notes Path");
    expect(unlinked.closest("a")).toBeNull();
  });

  it("loads more pages through the backend cursor", async () => {
    sessionMock.mockResolvedValue(signed);
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      const url = new URL(path, "http://localhost");
      if (url.pathname === "/paths/following") {
        if (!url.searchParams.get("cursor")) {
          return {
            items: [
              {
                path: { ...followedPage.items[0].path },
                progress: { courses_done: 1, courses_total: 3, percent: 33.33 },
              },
            ],
            next_cursor: "page-2",
          };
        }
        return {
          items: [
            {
              path: { ...followedPage.items[1].path },
              progress: { courses_done: 0, courses_total: 0, percent: 0 },
            },
          ],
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
    expect(await screen.findByText("Private Notes Path")).toBeInTheDocument();
    const cursors = vi
      .mocked(platformFetch)
      .mock.calls.map(([path]) => new URL(String(path), "http://localhost"))
      .filter(url => url.pathname === "/paths/following")
      .map(url => url.searchParams.get("cursor"));
    expect(cursors).toEqual([null, "page-2"]);
  });

  it("asks anonymous visitors to sign in and come back", async () => {
    serve({ session: anonymous });
    render(<FollowedPaths />);
    const link = await screen.findByRole("link", { name: "Sign in" });
    expect(link).toHaveAttribute("href", `/signin?next=${encodeURIComponent("/learn/paths")}`);
    expect(screen.getByText("Sign in to see the learning paths you follow.")).toBeInTheDocument();
    expect(screen.queryByText("Data Basics")).toBeNull();
  });

  it("shows an empty state that points at the Discover type filter", async () => {
    serve({ following: { items: [], next_cursor: null } });
    render(<FollowedPaths />);
    expect(
      await screen.findByText("You are not following any learning paths yet."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Browse learning paths" })).toHaveAttribute(
      "href",
      "/discover?kind=path",
    );
  });

  it("surfaces failures with a retry instead of an empty list", async () => {
    serve({
      followingError: new Error("offline"),
    });
    render(<FollowedPaths />);
    expect(await screen.findByText("Your followed paths could not be loaded.")).toBeInTheDocument();
    const before = vi
      .mocked(platformFetch)
      .mock.calls.filter(([path]) => String(path).startsWith("/paths/following")).length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(
        vi
          .mocked(platformFetch)
          .mock.calls.filter(([path]) => String(path).startsWith("/paths/following")).length,
      ).toBeGreaterThan(before),
    );
  });

  it("mounts on the learning path page next to goals and topic mastery", async () => {
    serve();
    render(<LearningPathPage />);
    expect(await screen.findByText("Paths you follow")).toBeInTheDocument();
    expect(screen.getByText("Data Basics")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create path" })).toBeNull();
    expect(screen.queryByRole("link", { name: /^Edit / })).toBeNull();
  });
});

describe("My Paths as an author", () => {
  beforeEach(() => {
    ui.context = { modes: [{ key: "learn" }, { key: "create" }] };
  });

  it("lists followed and created paths together, with Create path and an Edit link per editable path", async () => {
    serve({ authored: authoredPage });
    render(<LearningPathPage />);

    expect(await screen.findByText("My Created Path")).toBeInTheDocument();
    expect(screen.getByText("Your paths")).toBeInTheDocument();
    expect(screen.getByText("Data Basics")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create path" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit My Created Path" })).toHaveAttribute(
      "href",
      "/create/paths/p9",
    );
    // A followed path the author also created is one row with an Edit link.
    expect(screen.getByRole("link", { name: "Edit Private Notes Path" })).toHaveAttribute(
      "href",
      "/create/paths/p2",
    );
    expect(screen.getAllByText("Private Notes Path")).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "Edit Data Basics" })).toBeNull();
    expect(screen.getByText("2 courses")).toBeInTheDocument();
  });

  it("opens the create dialog from Create path", async () => {
    serve({ authored: authoredPage });
    render(<LearningPathPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Create path" }));
    expect(await screen.findByText("Create a path")).toBeInTheDocument();
  });

  it("keeps the followed paths visible when the created paths cannot be read", async () => {
    serve();
    const base = vi.mocked(platformFetch).getMockImplementation();
    vi.mocked(platformFetch).mockImplementation(async (path: string) => {
      if (new URL(path, "http://localhost").pathname === "/paths") throw new Error("offline");
      return base!(path);
    });
    render(<LearningPathPage />);

    expect(await screen.findByText("Data Basics")).toBeInTheDocument();
    expect(await screen.findByText("Your paths could not be loaded.")).toBeInTheDocument();
  });
});
