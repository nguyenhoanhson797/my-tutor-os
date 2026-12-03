import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { MarketDiscover } from "@/features/market/MarketDiscover";
import { platformFetch } from "@/shared/api/platform";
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

vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: vi.fn(),
}));

const anonymous = { user: null, tenant: null, memberships: [], csrf_token: "pre-session", permissions: [] };

const course: ListingView = {
  id: "l1",
  kind: "course",
  title: "Linear Algebra",
  description: "Vectors, matrices and linear maps from first principles.",
  category: "mathematics",
  language: "en",
  topic: "Mathematics",
  level: "beginner",
  duration_minutes: 90,
  cover_url: null,
  rating_avg: null,
  rating_count: 0,
  price: "free",
  module_count: 2,
  lesson_count: 5,
  assessment_count: 1,
  creator: { id: "creator-1", display_name: "Ada Lovelace", avatar_url: null },
  state: "approved",
  commerce_available: false,
};

const path: ListingView = {
  ...course,
  id: "pl1",
  kind: "path",
  title: "Data Basics",
  description: "An ordered path across three courses.",
  module_count: 3,
  lesson_count: 12,
  assessment_count: 2,
  duration_minutes: 180,
};

beforeEach(() => {
  nav.params = new URLSearchParams();
  nav.replace.mockReset();
  nav.push.mockReset();
  vi.mocked(platformFetch).mockReset();
  vi.mocked(platformFetch).mockImplementation(async (request: string) => {
    const url = new URL(request, "http://localhost");
    if (url.pathname === "/enrollments") return { items: [], next_cursor: null };
    if (url.pathname === "/catalog/featured") return { items: [], next_cursor: null };
    if (url.pathname === "/catalog/collections") return { items: [], next_cursor: null };
    if (url.pathname === "/catalog/listings") {
      if (url.searchParams.get("sort") === "newest" && url.searchParams.get("limit") === "4") {
        return { items: [], next_cursor: null };
      }
      return { items: [course, path], next_cursor: null };
    }
    throw new Error(`Unexpected request: ${request}`);
  });
});

afterEach(() => cleanup());

function lastListingsRequest() {
  const call = vi
    .mocked(platformFetch)
    .mock.calls.map(([path]) => new URL(String(path), "http://localhost"))
    .filter(url => url.pathname === "/catalog/listings")
    .at(-1);
  return call;
}

describe("Discover type filter", () => {
  it("renders a Type filter group with Any type, Courses and Learning paths", async () => {
    render(<MarketDiscover />);
    expect((await screen.findAllByRole("heading", { name: "Linear Algebra" })).length).toBeGreaterThan(0);
    const group = screen.getByRole("group", { name: "Type" });
    const values = within(group)
      .getAllByRole("radio")
      .map(radio => (radio as HTMLInputElement).value);
    expect(values).toEqual(["", "course", "path"]);
  });

  it("writes the type to the URL and requests only that kind", async () => {
    const first = render(<MarketDiscover />);
    await screen.findAllByRole("heading", { name: "Linear Algebra" });
    fireEvent.click(screen.getByRole("radio", { name: "Learning paths" }));
    await waitFor(() =>
      expect(nav.replace).toHaveBeenLastCalledWith("/discover?kind=path", expect.anything()),
    );
    first.unmount();

    nav.params = new URLSearchParams("kind=path");
    render(<MarketDiscover />);
    await waitFor(() => expect(lastListingsRequest()?.searchParams.get("kind")).toBe("path"));
    expect(screen.getByRole("heading", { name: "Data Basics" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Linear Algebra" })).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "All types" }));
    await waitFor(() => expect(nav.replace).toHaveBeenLastCalledWith("/discover", expect.anything()));
  });

  it("keeps the type when other filters change and treats it as an active filter", async () => {
    nav.params = new URLSearchParams("kind=path");
    render(<MarketDiscover />);
    await screen.findByRole("heading", { name: "Data Basics" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Beginner" }));
    await waitFor(() =>
      expect(nav.replace).toHaveBeenLastCalledWith("/discover?kind=path&level%5B%5D=beginner", expect.anything()),
    );
  });

  it("renders a path result as a path card, not an enrollable course card", async () => {
    render(<MarketDiscover />);
    const heading = await screen.findByRole("heading", { name: "Data Basics" });
    const card = heading.closest("article") as HTMLElement;
    expect(within(card).getByText("Learning path")).toBeInTheDocument();
    expect(within(card).getByText("3 courses")).toBeInTheDocument();
    expect(within(card).queryByText("Enroll now")).toBeNull();
    const courseHeading = (await screen.findAllByRole("heading", { name: "Linear Algebra" })).find(
      heading => heading.closest("article"),
    )!;
    const courseCard = courseHeading.closest("article") as HTMLElement;
    expect(within(courseCard).getByRole("link", { name: "Enroll now" })).toBeInTheDocument();
  });
});
