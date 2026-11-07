import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { MarketSearch } from "@/features/market/MarketSearch";
import type { ListingView } from "@/features/market/types";

initI18n("en");

const nav = vi.hoisted(() => ({
  params: new URLSearchParams("q=algebra"),
  pathname: "/search",
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => nav.params,
  usePathname: () => nav.pathname,
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
}));

const api = vi.hoisted(() => ({ fetch: vi.fn(), session: vi.fn() }));
vi.mock("@/features/platform/api", async importOriginal => {
  const actual = await importOriginal<typeof import("@/features/platform/api")>();
  return { ...actual, platformFetch: api.fetch, loadSession: api.session };
});

const anonymous = { user: null, tenant: null, memberships: [], csrf_token: "pre-session", permissions: [] };
const course: ListingView = {
  id: "l1",
  title: "Linear Algebra",
  description: "Vectors and matrices.",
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

beforeEach(() => {
  nav.params = new URLSearchParams("q=algebra");
  nav.replace.mockReset();
  api.fetch.mockReset();
  api.session.mockReset();
  api.session.mockResolvedValue(anonymous);
});

afterEach(() => cleanup());

describe("Search results", () => {
  it("requests the catalog with the query from the URL and shows the results", async () => {
    api.fetch.mockImplementation(async (path: string) => {
      const url = new URL(path, "http://localhost");
      if (url.pathname === "/catalog/listings") return { items: [course], next_cursor: null };
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<MarketSearch />);
    expect(await screen.findByRole("heading", { level: 1, name: "Search results" })).toBeInTheDocument();
    expect(screen.getByText("Results for “algebra”")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Linear Algebra" })).toBeInTheDocument();
    const request = new URL(String(api.fetch.mock.calls.find(([path]) => String(path).startsWith("/catalog/listings"))?.[0]), "http://localhost");
    expect(request.searchParams.get("q")).toBe("algebra");
  });

  it("shows an empty search state with a link to Discover", async () => {
    api.fetch.mockImplementation(async () => ({ items: [], next_cursor: null }));
    render(<MarketSearch />);
    expect(await screen.findByText("No courses match your search.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Discover" })).toHaveAttribute("href", "/discover");
  });

  it("puts a new search query into the URL", async () => {
    api.fetch.mockImplementation(async () => ({ items: [course], next_cursor: null }));
    render(<MarketSearch />);
    const input = screen.getByRole("searchbox", { name: "Search courses" });
    fireEvent.change(input, { target: { value: "vectors" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", keyCode: 13 });
    await waitFor(() => expect(nav.replace).toHaveBeenLastCalledWith("/search?q=vectors", expect.anything()));
  });
});
