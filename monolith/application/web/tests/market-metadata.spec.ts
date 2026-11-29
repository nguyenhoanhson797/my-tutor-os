import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/backend-runtime-config", () => ({ resolveBackendApiBase: () => "http://backend.test" }));

const listing = {
  id: "l1",
  title: "Linear Algebra",
  description: "Vectors, matrices and linear maps from first principles.",
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ listing }), { status: 200 })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// A cold dynamic import of the page module; on this 4-core box it asks for 50 s
// alone and 85 s when two workers share the CPU, so a loaded machine must not
// fail a correct test on the 60 s mark.
it("renders the course title and description into server metadata", { timeout: 120_000 }, async () => {
  const { generateMetadata } = await import("@/app/(market)/courses/[listingId]/page");
  const metadata = await generateMetadata({ params: Promise.resolve({ listingId: "l1" }) });
  expect(metadata.title).toBe("Linear Algebra | MyTutorOS");
  expect(metadata.description).toBe(listing.description);
  expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toBe("http://backend.test/api/v1/catalog/listings/l1");
});

it("falls back to page metadata when the public listing cannot be read", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
  const { generateMetadata } = await import("@/app/(market)/courses/[listingId]/page");
  const metadata = await generateMetadata({ params: Promise.resolve({ listingId: "missing" }) });
  expect(metadata.title).toBe("Course details | MyTutorOS");
  expect(metadata.description).toBe("View this course on MyTutorOS.");
});

it("gives the public market pages a title and description", async () => {
  const discover = await import("@/app/(market)/discover/page");
  expect(discover.metadata.title).toBe("Discover courses | MyTutorOS");
  expect(discover.metadata.description).toBe("Browse free courses from creators across MyTutorOS.");
  const search = await import("@/app/(market)/search/page");
  expect(search.metadata.title).toBe("Search courses | MyTutorOS");
  const creator = await import("@/app/(market)/creators/[id]/page");
  expect(creator.metadata.title).toBe("Creator profile | MyTutorOS");
});
