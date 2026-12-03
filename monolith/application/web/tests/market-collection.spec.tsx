import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { MarketCollection } from "@/features/market/MarketCollection";
import { PlatformApiError } from "@/shared/api/platform";
import type { ListingView } from "@/features/market/types";

initI18n("en");

const api = vi.hoisted(() => ({ fetch: vi.fn(), session: vi.fn() }));
vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: api.fetch, loadSession: api.session };
});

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

const collection = {
  id: "collection-1",
  slug: "math-starters",
  title: "Math starters",
  description: "Beginner-friendly math courses.",
  cover_url: null,
  published: true,
  position: 0,
  item_count: 1,
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
};

function serve(handler: (url: URL) => unknown) {
  api.fetch.mockImplementation(async (path: string) => {
    const url = new URL(path, "http://localhost");
    const result = handler(url);
    if (result instanceof Error) throw result;
    return result;
  });
}

beforeEach(() => {
  api.fetch.mockReset();
  api.session.mockReset();
  api.session.mockResolvedValue(anonymous);
});

afterEach(() => cleanup());

describe("Collection page", () => {
  it("reads GET /catalog/collections/{slug} and shows the collection and its items", async () => {
    serve(url => {
      if (url.pathname === "/catalog/collections/math-starters") {
        return { collection, items: [course], next_cursor: null };
      }
      if (url.pathname === "/enrollments") return { items: [], next_cursor: null };
      throw new Error(`Unexpected request: ${url.pathname}`);
    });
    render(<MarketCollection slug="math-starters" />);

    expect(await screen.findByRole("heading", { level: 1, name: "Math starters" })).toBeInTheDocument();
    expect(screen.getByText("Beginner-friendly math courses.")).toBeInTheDocument();
    const heading = await screen.findByRole("heading", { name: "Linear Algebra" });
    expect(heading.closest("article")).not.toBeNull();
    const request = new URL(
      String(api.fetch.mock.calls.find(([path]) => String(path).startsWith("/catalog/collections"))?.[0]),
      "http://localhost",
    );
    expect(request.pathname).toBe("/catalog/collections/math-starters");
  });

  it("shows a not-available state on a real 404", async () => {
    serve(url => {
      if (url.pathname === "/catalog/collections/missing") {
        return new PlatformApiError(404, {
          code: "not_found",
          message: "Not found",
          details: {},
          request_id: "r",
        });
      }
      if (url.pathname === "/enrollments") return { items: [], next_cursor: null };
      throw new Error(`Unexpected request: ${url.pathname}`);
    });
    render(<MarketCollection slug="missing" />);
    expect(await screen.findByText("This collection is not available.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Discover" })).toHaveAttribute("href", "/discover");
  });

  it("offers a retry for an outage instead of claiming the collection is gone", async () => {
    let attempts = 0;
    serve(url => {
      if (url.pathname === "/catalog/collections/math-starters") {
        attempts += 1;
        if (attempts === 1) return new Error("service unavailable");
        return { collection, items: [course], next_cursor: null };
      }
      if (url.pathname === "/enrollments") return { items: [], next_cursor: null };
      throw new Error(`Unexpected request: ${url.pathname}`);
    });
    render(<MarketCollection slug="math-starters" />);
    expect(await screen.findByText("This collection could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText("This collection is not available.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: "Math starters" })).toBeInTheDocument(),
    );
  });

  it("renders an empty collection without a grid", async () => {
    serve(url => {
      if (url.pathname === "/catalog/collections/math-starters") {
        return { collection: { ...collection, item_count: 0 }, items: [], next_cursor: null };
      }
      if (url.pathname === "/enrollments") return { items: [], next_cursor: null };
      throw new Error(`Unexpected request: ${url.pathname}`);
    });
    render(<MarketCollection slug="math-starters" />);
    expect(await screen.findByText("No courses match these filters.")).toBeInTheDocument();
    expect(screen.queryByRole("article")).toBeNull();
  });
});
