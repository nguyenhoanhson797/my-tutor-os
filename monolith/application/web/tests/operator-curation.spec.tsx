import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { OperatorConsole } from "@/features/operator/OperatorConsole";

initI18n("en");

const auth = vi.hoisted(() => ({ session: null as null | Record<string, unknown> }));
vi.mock("@/features/platform/identity/SessionProvider", () => ({
  usePlatformSession: () => ({
    session: auth.session,
    loading: false,
    error: null,
    errorStatus: null,
    refresh: vi.fn(),
    accept: vi.fn(),
  }),
}));

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: api.fetch };
});

const operator = {
  user: { id: "operator-1", email: "op@example.test", display_name: "Operator", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  csrf_token: "session-token",
  permissions: ["platform.operator", "catalog.moderate"],
};

const report = {
  id: "report-1",
  listing_id: "listing-1",
  reason: "copyright",
  description: "Copied from another course.",
  state: "open",
  created_at: "2026-11-01T00:00:00Z",
};

function catalogListing(id: string, title: string) {
  return {
    id,
    kind: "course",
    title,
    description: "Vectors.",
    category: "mathematics",
    language: "en",
    topic: "Mathematics",
    level: "beginner",
    duration_minutes: 90,
    cover_url: null,
    rating_avg: null,
    rating_count: 0,
    price: "free",
    module_count: 1,
    lesson_count: 2,
    assessment_count: 0,
    creator: { id: "creator-1", display_name: "Ada Lovelace", avatar_url: null },
    state: "approved",
    commerce_available: false,
  };
}

const algebra = catalogListing("listing-1", "Linear Algebra");
const geometry = catalogListing("listing-2", "Euclidean Geometry");

function collection(overrides: Record<string, unknown> = {}) {
  return {
    id: "collection-1",
    slug: "math-starters",
    title: "Math starters",
    description: "Beginner-friendly math.",
    cover_url: null,
    published: false,
    position: 0,
    item_count: 0,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

type State = {
  featured: { position: number; listing: ReturnType<typeof catalogListing> }[];
  collections: ReturnType<typeof collection>[];
  detailItems: Record<string, ReturnType<typeof catalogListing>[]>;
};

function serve(state: State) {
  api.fetch.mockImplementation(
    async (path: string, options?: { method?: string; body?: unknown }) => {
      const url = new URL(path, "http://localhost");
      const method = options?.method ?? "GET";
      if (method === "POST" && url.pathname.endsWith("/decision")) return { ok: true };
      if (url.pathname === "/platform-admin/reports") return { items: [report], next_cursor: null };
      if (url.pathname === "/platform-admin/listings") {
        const wanted = url.searchParams.get("state");
        if (wanted === "approved") {
          return { items: [algebra, geometry], next_cursor: null };
        }
        return { items: [algebra], next_cursor: null };
      }
      if (url.pathname === "/platform-admin/audit") return { items: [], next_cursor: null };
      if (url.pathname === "/platform-admin/catalog/featured") {
        if (method === "PUT") {
          const body = options?.body as { listing_ids: string[] };
          const byId = new Map([algebra, geometry].map(item => [item.id, item] as const));
          state.featured = body.listing_ids.map((id, position) => ({
            position,
            listing: byId.get(id)!,
          }));
        }
        return { items: state.featured, next_cursor: null };
      }
      const editMatch = url.pathname.match(
        /^\/platform-admin\/catalog\/collections\/([^/]+)$/,
      );
      if (editMatch && method === "PATCH") {
        const body = options?.body as { title?: string; description?: string };
        state.collections = state.collections.map(item =>
          item.id === editMatch[1]
            ? { ...item, title: body.title ?? item.title, description: body.description ?? item.description }
            : item,
        );
        return state.collections.find(item => item.id === editMatch[1]);
      }
      if (editMatch && method === "DELETE") {
        state.collections = state.collections.filter(item => item.id !== editMatch[1]);
        return { deleted: true };
      }
      if (url.pathname === "/platform-admin/catalog/collections") {
        if (method === "POST") {
          const body = options?.body as { slug: string; title: string; description?: string };
          const created = collection({
            slug: body.slug,
            title: body.title,
            description: body.description ?? "",
          });
          state.collections = [...state.collections, created];
          return created;
        }
        return { items: state.collections, next_cursor: null };
      }
      const itemMatch = url.pathname.match(
        /^\/platform-admin\/catalog\/collections\/([^/]+)\/items$/,
      );
      if (itemMatch && method === "PUT") {
        const body = options?.body as { listing_ids: string[] };
        const byId = new Map([algebra, geometry].map(item => [item.id, item] as const));
        state.detailItems[itemMatch[1]] = body.listing_ids.map(id => byId.get(id)!);
        return { collection: state.collections[0], items: state.detailItems[itemMatch[1]], next_cursor: null };
      }
      const publishMatch = url.pathname.match(
        /^\/platform-admin\/catalog\/collections\/([^/]+)\/(publish|unpublish)$/,
      );
      if (publishMatch && method === "POST") {
        const id = publishMatch[1];
        const published = publishMatch[2] === "publish";
        state.collections = state.collections.map(item =>
          item.id === id ? { ...item, published } : item,
        );
        return state.collections.find(item => item.id === id);
      }
      const slugMatch = url.pathname.match(/^\/catalog\/collections\/([^/]+)$/);
      if (slugMatch) {
        const found = state.collections.find(item => item.slug === decodeURIComponent(slugMatch[1]));
        return {
          collection: found ?? collection(),
          items: state.detailItems[found?.id ?? "collection-1"] ?? [],
          next_cursor: null,
        };
      }
      throw new Error(`Unexpected request: ${method} ${path}`);
    },
  );
}

function callsTo(pathname: string, method = "GET") {
  return api.fetch.mock.calls.filter(([path, options]) => {
    const url = new URL(String(path), "http://localhost");
    return url.pathname === pathname && ((options as { method?: string } | undefined)?.method ?? "GET") === method;
  });
}

function lastBody(pathname: string, method: string) {
  const call = callsTo(pathname, method).at(-1);
  return (call?.[1] as { body?: unknown } | undefined)?.body;
}

beforeEach(() => {
  auth.session = operator;
  api.fetch.mockReset();
});

afterEach(() => cleanup());

async function openCuration(state: State) {
  serve(state);
  render(<OperatorConsole />);
  await screen.findByText("Copied from another course.");
  fireEvent.click(screen.getByRole("tab", { name: "Curation" }));
}

describe("Curation: featured listings", () => {
  it("reorders the featured list with the operator's order and PUTs the new ids", async () => {
    const state: State = {
      featured: [
        { position: 0, listing: algebra },
        { position: 1, listing: geometry },
      ],
      collections: [],
      detailItems: {},
    };
    await openCuration(state);
    expect(await screen.findByText("Linear Algebra")).toBeInTheDocument();

    // The first row's "Move down" swaps it with the second; the whole order is PUT.
    const moveDown = screen.getAllByRole("button", { name: "Move down" });
    fireEvent.click(moveDown[0]);

    await waitFor(() =>
      expect(lastBody("/platform-admin/catalog/featured", "PUT")).toEqual({
        listing_ids: ["listing-2", "listing-1"],
      }),
    );
    expect(state.featured.map(entry => entry.listing.id)).toEqual(["listing-2", "listing-1"]);
    expect(await screen.findByText("Featured order saved.")).toBeInTheDocument();
  });

  it("adds an approved listing to the featured list and removes one", async () => {
    const state: State = {
      featured: [{ position: 0, listing: algebra }],
      collections: [],
      detailItems: {},
    };
    await openCuration(state);

    // The picker offers only approved listings that are not already featured.
    const picker = (await screen.findByText("Add a listing")).closest("div") as HTMLElement;
    expect(within(picker).queryByText("Linear Algebra")).toBeNull();
    fireEvent.click(within(picker).getByRole("button", { name: "Add" }));

    await waitFor(() =>
      expect(lastBody("/platform-admin/catalog/featured", "PUT")).toEqual({
        listing_ids: ["listing-1", "listing-2"],
      }),
    );

    // The row's Remove takes it back out.
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    await waitFor(() =>
      expect(lastBody("/platform-admin/catalog/featured", "PUT")).toEqual({
        listing_ids: ["listing-2"],
      }),
    );
  });
});

describe("Curation: collections", () => {
  it("creates a collection with its items and then publishes it", async () => {
    const state: State = { featured: [], collections: [], detailItems: {} };
    await openCuration(state);

    fireEvent.click(await screen.findByRole("button", { name: "New collection" }));
    fireEvent.change(await screen.findByLabelText("Title"), {
      target: { value: "Math starters" },
    });
    fireEvent.change(screen.getByLabelText("Slug"), { target: { value: "math-starters" } });

    // Add one approved listing to the new collection before saving.
    const itemPicker = screen.getByText("Collection items").closest("div") as HTMLElement;
    fireEvent.click(within(itemPicker).getAllByRole("button", { name: "Add" })[0]);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(lastBody("/platform-admin/catalog/collections", "POST")).toEqual({
        slug: "math-starters",
        title: "Math starters",
        description: "",
        cover_url: null,
      }),
    );
    await waitFor(() =>
      expect(lastBody("/platform-admin/catalog/collections/collection-1/items", "PUT")).toEqual({
        listing_ids: ["listing-1"],
      }),
    );
    expect(state.detailItems["collection-1"].map(item => item.id)).toEqual(["listing-1"]);

    // The new row is unpublished; Publish POSTs the publish route.
    const publish = await screen.findByRole("button", { name: "Publish" });
    fireEvent.click(publish);
    await waitFor(() =>
      expect(callsTo("/platform-admin/catalog/collections/collection-1/publish", "POST")).toHaveLength(1),
    );
    expect(state.collections[0].published).toBe(true);
    expect(await screen.findByText("Collection published.")).toBeInTheDocument();
    // Once published, the row offers Unpublish instead.
    expect(await screen.findByRole("button", { name: "Unpublish" })).toBeInTheDocument();
  });

  it("edits an existing collection's items and can unpublish it", async () => {
    const state: State = {
      featured: [],
      collections: [collection({ published: true, item_count: 1 })],
      detailItems: { "collection-1": [algebra] },
    };
    await openCuration(state);

    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const itemPicker = (await screen.findByText("Collection items")).closest("div") as HTMLElement;
    // The existing item is listed; add the other approved listing after it.
    expect(within(itemPicker).getByText("Linear Algebra")).toBeInTheDocument();
    fireEvent.click(within(itemPicker).getAllByRole("button", { name: "Add" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(lastBody("/platform-admin/catalog/collections/collection-1/items", "PUT")).toEqual({
        listing_ids: ["listing-1", "listing-2"],
      }),
    );

    fireEvent.click(await screen.findByRole("button", { name: "Unpublish" }));
    await waitFor(() =>
      expect(callsTo("/platform-admin/catalog/collections/collection-1/unpublish", "POST")).toHaveLength(1),
    );
    expect(state.collections[0].published).toBe(false);
  });
});
