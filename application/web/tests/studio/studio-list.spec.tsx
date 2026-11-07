import "./setup";
import { App } from "antd";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CourseDraft } from "@/features/platform/contracts";
import { StudioList } from "@/features/studio/StudioList";

const api = vi.hoisted(() => vi.fn());
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("@/features/platform/api", async importOriginal => ({
  ...(await importOriginal<typeof import("@/features/platform/api")>()),
  platformFetch: api,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => nav,
  usePathname: () => "/create",
  useSearchParams: () => new URLSearchParams(),
}));

const course = (id: string, title: string): CourseDraft => ({
  id,
  tenant_id: "tenant",
  title,
  description: "",
  revision: 2,
  modules: [],
});

let created: CourseDraft;

function defaultRoute(path: string) {
  if (path === "/courses") {
    return {
      items: [course("c1", "HTTP Basics"), course("c2", "Algebra")],
      next_cursor: null,
    };
  }
  if (path.startsWith("/courses/c1/releases")) {
    return {
      items: [
        {
          id: "r1",
          course_id: "c1",
          release_number: 1,
          content_hash: "abc",
          published_at: "2026-11-01T00:00:00Z",
        },
        {
          id: "r2",
          course_id: "c1",
          release_number: 2,
          content_hash: "def",
          published_at: "2026-11-02T00:00:00Z",
        },
      ],
      next_cursor: null,
    };
  }
  if (path.startsWith("/courses/c2/releases")) {
    return { items: [], next_cursor: null };
  }
  if (path.startsWith("/catalog/my-listings")) {
    return {
      items: [
        {
          id: "l1",
          title: "HTTP Basics",
          release_id: "r2",
          state: "approved",
          category: "technology",
          language: "en",
          price: "free",
        },
      ],
      next_cursor: null,
    };
  }
  return null;
}

function route() {
  api.mockImplementation((path: string, options?: { method?: string }) => {
    if (path === "/courses" && options?.method === "POST") return Promise.resolve(created);
    return Promise.resolve(defaultRoute(path));
  });
}

async function renderList(agentAvailable = false) {
  await act(async () => {
    render(
      <App>
        <StudioList agentAvailable={agentAvailable} />
      </App>,
    );
  });
}

beforeEach(() => {
  api.mockReset();
  nav.push.mockReset();
  created = course("new", "Physics");
  route();
});

describe("StudioList", () => {
  it("shows draft, published and listing state chips", async () => {
    await renderList();
    expect(await screen.findByText("HTTP Basics")).toBeInTheDocument();
    expect(screen.getAllByText("Draft")).toHaveLength(2);
    expect(screen.getByText("Published")).toBeInTheDocument();
    expect(screen.getByText("Unpublished")).toBeInTheDocument();
    expect(screen.getByText("Listing: Live in the marketplace")).toBeInTheDocument();
  });

  it("links each course to its builder", async () => {
    await renderList();
    const link = await screen.findByRole("link", { name: /HTTP Basics/ });
    expect(link).toHaveAttribute("href", "/create/courses/c1/builder");
  });

  it("opens the create dialog when the sidebar links in with ?new=1", async () => {
    window.history.replaceState(null, "", "/create?new=1");
    try {
      await renderList();
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("Create a course")).toBeInTheDocument();
      expect(window.location.search).toBe("");
    } finally {
      window.history.replaceState(null, "", "/create");
    }
  });

  it("hides Create with AI until the agent panel exists", async () => {
    await renderList(false);
    expect(await screen.findByText("HTTP Basics")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create course" }));
    expect(screen.queryByText("Create with AI")).toBeNull();
  });

  it("offers Create with AI when the agent is available and opens the builder with the panel", async () => {
    created = course("new", "Physics");
    await renderList(true);
    expect(await screen.findByText("HTTP Basics")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create course" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Course title"), {
      target: { value: "Physics" },
    });
    fireEvent.click(within(dialog).getByRole("radio", { name: /Create with AI/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create with AI" }));
    await waitFor(() =>
      expect(nav.push).toHaveBeenCalledWith("/create/courses/new/builder?agent=1"),
    );
    expect(api).toHaveBeenCalledWith(
      "/courses",
      expect.objectContaining({
        method: "POST",
        body: { title: "Physics", description: "", modules: [] },
      }),
    );
  });

  it("creates a blank course and opens the course tab", async () => {
    created = course("blank", "Chemistry");
    await renderList();
    expect(await screen.findByText("HTTP Basics")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create course" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Course title"), {
      target: { value: "Chemistry" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/create/courses/blank/course"));
  });
});
