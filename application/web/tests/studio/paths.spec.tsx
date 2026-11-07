import "./setup";
import { App } from "antd";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PlatformApiError } from "@/features/platform/api";
import { PathList } from "@/features/studio/paths/PathList";
import { PathEditor } from "@/features/studio/paths/PathEditor";

const api = vi.hoisted(() => vi.fn());
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("@/features/platform/api", async importOriginal => ({
  ...(await importOriginal<typeof import("@/features/platform/api")>()),
  platformFetch: api,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => nav,
  usePathname: () => "/create/paths",
  useSearchParams: () => new URLSearchParams(),
}));

const summary = {
  id: "p1",
  title: "Data Basics",
  description: "A starter path.",
  topic: "Data",
  level: "beginner",
  visibility: "private",
  revision: 3,
  item_count: 2,
  creator: { id: "user-1", display_name: "Creator" },
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-02T00:00:00Z",
};

const detail = {
  ...summary,
  cover_asset_id: null,
  items: [
    {
      position: 0,
      hidden: false,
      note: "Start here",
      release_id: "r1",
      course: {
        title: "Spreadsheets",
        description: "",
        duration_minutes: 40,
        lesson_count: 4,
        assessment_count: 1,
        listing_id: "cl-1",
      },
    },
    {
      position: 1,
      hidden: false,
      note: null,
      release_id: "r2",
      course: {
        title: "SQL Intro",
        description: "",
        duration_minutes: 60,
        lesson_count: 5,
        assessment_count: 2,
        listing_id: null,
      },
    },
  ],
  hidden_item_count: 0,
  viewer_can_edit: true,
  owner_id: "user-1",
};

const courses = {
  items: [
    { id: "c1", tenant_id: "t", title: "Spreadsheets", description: "", revision: 2, modules: [] },
    { id: "c2", tenant_id: "t", title: "Draft Only", description: "", revision: 1, modules: [] },
    { id: "c3", tenant_id: "t", title: "Advanced Charts", description: "", revision: 4, modules: [] },
  ],
  next_cursor: null,
};

const release = (id: string, courseId: string, number: number) => ({
  id,
  course_id: courseId,
  release_number: number,
  content_hash: "h",
  published_at: "2026-11-01T00:00:00Z",
});

function editorRoute(options: { listings?: unknown[]; patch?: unknown } = {}) {
  api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown; revision?: number }) => {
    const url = new URL(path, "http://localhost");
    const base = url.pathname;
    if (base === "/paths/p1" && init?.method === "PATCH") {
      if (options.patch) throw options.patch;
      const body = init.body as { items: { release_id: string; note: string | null }[] };
      return {
        ...detail,
        revision: 4,
        items: body.items.map((item, index) => {
          const known = detail.items.find(original => original.release_id === item.release_id);
          return {
            position: index,
            hidden: false,
            note: item.note,
            release_id: item.release_id,
            course: known?.course ?? {
              title: "Advanced Charts",
              description: "",
              duration_minutes: 20,
              lesson_count: 2,
              assessment_count: 0,
              listing_id: null,
            },
          };
        }),
      };
    }
    if (base === "/paths/p1") return detail;
    if (base === "/catalog/my-listings") return { items: options.listings ?? [], next_cursor: null };
    if (base === "/catalog/listings" && init?.method === "POST") {
      throw new PlatformApiError(422, {
        code: "listing_checks_failed",
        message: "Listing checks failed",
        details: { checks: [{ code: "empty_path", path: "items", message: "Add at least one course" }] },
        request_id: "r",
      });
    }
    if (base === "/courses") return courses;
    if (base === "/courses/c1/releases") return { items: [release("r1", "c1", 1)], next_cursor: null };
    if (base === "/courses/c2/releases") return { items: [], next_cursor: null };
    if (base === "/courses/c3/releases") return { items: [release("r3", "c3", 1)], next_cursor: null };
    if (base === "/assets") return { items: [], next_cursor: null };
    throw new Error(`Unexpected request: ${path}`);
  });
}

function renderEditor() {
  return render(
    <App>
      <PathEditor pathId="p1" />
    </App>,
  );
}

beforeEach(() => {
  api.mockReset();
  nav.push.mockReset();
  nav.replace.mockReset();
});

describe("PathList", () => {
  it("renders the author's paths with counts and links to the editor", async () => {
    api.mockResolvedValue({ items: [summary], next_cursor: null });
    render(
      <App>
        <PathList />
      </App>,
    );
    const link = await screen.findByRole("link", { name: /Data Basics/ });
    expect(link).toHaveAttribute("href", "/create/paths/p1");
    expect(screen.getByText("2 courses")).toBeInTheDocument();
    expect(screen.getByText("Private")).toBeInTheDocument();
  });

  it("creates a path and opens its editor", async () => {
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path === "/paths" && init?.method === "POST") return { ...summary, id: "pnew", item_count: 0 };
      if (path === "/paths") return { items: [summary], next_cursor: null };
      throw new Error(`Unexpected request: ${path}`);
    });
    render(
      <App>
        <PathList />
      </App>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Create path" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Path title"), {
      target: { value: "Exam Prep" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/paths",
        expect.objectContaining({
          method: "POST",
          body: expect.objectContaining({ title: "Exam Prep", items: [] }),
        }),
      ),
    );
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/create/paths/pnew"));
  });

  it("shows an honest empty state when the author has no paths", async () => {
    api.mockResolvedValue({ items: [], next_cursor: null });
    render(
      <App>
        <PathList />
      </App>,
    );
    expect(await screen.findByText("No paths yet. Create a path to order your courses.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Data Basics/ })).toBeNull();
  });

  it("deletes an unlisted path and refreshes the list", async () => {
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path === "/paths/p1" && init?.method === "DELETE") return { deleted: true };
      if (path === "/paths") return { items: [summary], next_cursor: null };
      throw new Error(`Unexpected request: ${path}`);
    });
    render(
      <App>
        <PathList />
      </App>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Delete path Data Basics" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith("/paths/p1", expect.objectContaining({ method: "DELETE" })),
    );
  });

  it("reports a listed path honestly instead of deleting it", async () => {
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (path === "/paths/p1" && init?.method === "DELETE") {
        throw new PlatformApiError(409, {
          code: "conflict",
          message: "This path has a catalog listing; take the listing down before deleting",
          details: {},
          request_id: "r",
        });
      }
      if (path === "/paths") return { items: [summary], next_cursor: null };
      throw new Error(`Unexpected request: ${path}`);
    });
    render(
      <App>
        <PathList />
      </App>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Delete path Data Basics" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(
      await screen.findByText("A path with a marketplace listing cannot be deleted. Take down the listing first."),
    ).toBeInTheDocument();
  });
});

describe("PathEditor", () => {
  it("renders the saved items in order with their notes", async () => {
    editorRoute();
    renderEditor();
    expect(await screen.findByText("Spreadsheets")).toBeInTheDocument();
    expect(screen.getByText("SQL Intro")).toBeInTheDocument();
    const first = screen.getByText("Spreadsheets").closest("li");
    const second = screen.getByText("SQL Intro").closest("li");
    // Same runtime assertion: truthy exactly when `first` precedes `second`.
    expect(
      first && second
        ? first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING
        : 0,
    ).toBeTruthy();
    expect(screen.getByText("Start here")).toBeInTheDocument();
    expect(screen.getByText("4 lessons")).toBeInTheDocument();
  });

  it("reorders items with the keyboard and saves the new order with If-Match", async () => {
    editorRoute();
    renderEditor();
    const handle = await screen.findByRole("button", { name: "Move Spreadsheets" });
    handle.focus();
    fireEvent.keyDown(handle, { key: " ", code: "Space" });
    fireEvent.keyDown(handle, { key: "ArrowDown", code: "ArrowDown" });
    fireEvent.keyDown(handle, { key: " ", code: "Space" });
    expect(await screen.findByText("Moved Spreadsheets down")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/paths/p1",
        expect.objectContaining({
          method: "PATCH",
          revision: 3,
          body: expect.objectContaining({
            items: [
              { release_id: "r2", note: null },
              { release_id: "r1", note: "Start here" },
            ],
          }),
        }),
      ),
    );
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("offers only published releases in the picker and never a draft", async () => {
    editorRoute();
    renderEditor();
    fireEvent.click(await screen.findByRole("button", { name: "Add course" }));
    const dialog = await screen.findByRole("dialog");
    // The picker verified each course's releases, including the draft with none.
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith("/courses/c2/releases?limit=100", expect.anything()),
    );
    expect(await within(dialog).findByText("Advanced Charts")).toBeInTheDocument();
    expect(within(dialog).getByText("Spreadsheets")).toBeInTheDocument();
    // A release already in the path cannot be picked twice: the backend rejects duplicates.
    expect(within(dialog).getByRole("button", { name: "Add Spreadsheets" })).toBeDisabled();
    expect(within(dialog).queryByText("Draft Only")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add Advanced Charts" }));
    await waitFor(() => expect(screen.getByText("Advanced Charts")).toBeInTheDocument());
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/paths/p1",
        expect.objectContaining({
          method: "PATCH",
          body: expect.objectContaining({
            items: expect.arrayContaining([{ release_id: "r3", note: null }]),
          }),
        }),
      ),
    );
  });

  it("edits a step note and removes an item through the save", async () => {
    editorRoute();
    renderEditor();
    fireEvent.click(await screen.findByRole("button", { name: "Add note for SQL Intro" }));
    fireEvent.change(screen.getByLabelText("Note for SQL Intro"), {
      target: { value: "Watch for the quiz" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove SQL Intro" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/paths/p1",
        expect.objectContaining({
          method: "PATCH",
          body: expect.objectContaining({
            items: [{ release_id: "r1", note: "Start here" }],
          }),
        }),
      ),
    );
  });

  it("shows a conflict state and reloads when the server revision moved", async () => {
    editorRoute({
      patch: new PlatformApiError(412, {
        code: "revision_conflict",
        message: "Draft changed; reload before saving",
        details: { revision: 5 },
        request_id: "r",
      }),
    });
    renderEditor();
    fireEvent.click(await screen.findByRole("button", { name: "Save changes" }));
    expect(
      await screen.findByText(/This path changed on the server/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();

    const loadsBefore = api.mock.calls.filter(([path]) => path === "/paths/p1").length;
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() =>
      expect(api.mock.calls.filter(([path]) => path === "/paths/p1").length).toBe(loadsBefore + 1),
    );
    await waitFor(() =>
      expect(screen.queryByText(/This path changed on the server/)).toBeNull(),
    );
  });

  it("shows the automated listing check results when the marketplace refuses the path", async () => {
    editorRoute();
    renderEditor();
    fireEvent.click(await screen.findByRole("button", { name: "Submit listing" }));
    expect(await screen.findByText("Add at least one course")).toBeInTheDocument();
    expect(screen.getByText("Listing checks did not pass:")).toBeInTheDocument();
  });

  it("submits a path listing and shows it live with a public link", async () => {
    const listing = {
      id: "pl1",
      kind: "path",
      title: "Data Basics",
      description: "A starter path.",
      category: "technology",
      language: "en",
      topic: null,
      level: "beginner",
      duration_minutes: 100,
      cover_url: null,
      rating_avg: null,
      rating_count: 0,
      price: "free",
      module_count: 2,
      lesson_count: 9,
      assessment_count: 3,
      creator: { id: "user-1", display_name: "Creator", avatar_url: null },
      state: "approved",
      commerce_available: false,
      release_id: null,
      path_id: "p1",
      creator_id: "user-1",
    };
    api.mockImplementation(async (path: string, init?: { method?: string; body?: unknown }) => {
      const base = new URL(path, "http://localhost").pathname;
      if (base === "/catalog/listings" && init?.method === "POST") {
        expect(init.body).toMatchObject({ kind: "path", path_id: "p1", category: "technology", language: "en" });
        return listing;
      }
      if (base === "/catalog/my-listings") {
        return { items: api.mock.calls.some(call => call[1]?.method === "POST") ? [listing] : [], next_cursor: null };
      }
      if (base === "/paths/p1") return detail;
      if (base === "/assets") return { items: [], next_cursor: null };
      throw new Error(`Unexpected request: ${path}`);
    });
    renderEditor();
    fireEvent.click(await screen.findByRole("button", { name: "Submit listing" }));
    expect(await screen.findByText("Listing: Live in the marketplace")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View in the marketplace" })).toHaveAttribute("href", "/paths/pl1");
  });

  it("keeps a path without a listing unlisted and says so", async () => {
    editorRoute();
    renderEditor();
    expect(await screen.findByText("Not listed")).toBeInTheDocument();
  });

  it("disables adding courses at the backend limit of 30 items", async () => {
    const full = {
      ...detail,
      item_count: 30,
      items: Array.from({ length: 30 }, (_, index) => ({
        position: index,
        hidden: false,
        note: null,
        release_id: `r${index}`,
        course: {
          title: `Course ${index}`,
          description: "",
          duration_minutes: 10,
          lesson_count: 1,
          assessment_count: 0,
          listing_id: null,
        },
      })),
    };
    api.mockImplementation(async (path: string) => {
      const base = new URL(path, "http://localhost").pathname;
      if (base === "/paths/p1") return full;
      if (base === "/catalog/my-listings") return { items: [], next_cursor: null };
      if (base === "/assets") return { items: [], next_cursor: null };
      throw new Error(`Unexpected request: ${path}`);
    });
    renderEditor();
    expect(await screen.findByText("Course 0")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add course" })).toBeDisabled();
    expect(screen.getByText("A path holds at most 30 courses.")).toBeInTheDocument();
  });

  it("renders a read-only notice for a path the caller does not manage", async () => {
    api.mockImplementation(async (path: string) => {
      const base = new URL(path, "http://localhost").pathname;
      if (base === "/paths/p1") return { ...detail, viewer_can_edit: false, owner_id: undefined, cover_asset_id: null };
      if (base === "/assets") return { items: [], next_cursor: null };
      throw new Error(`Unexpected request: ${path}`);
    });
    renderEditor();
    expect(await screen.findByText("You do not manage this path.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });
});
