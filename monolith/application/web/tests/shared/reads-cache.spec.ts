import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  cachedRead,
  invalidateCachedReads,
  resetReadCacheForTests,
  setReadCacheEnabledForTests,
} from "@/shared/api/reads";
import {
  fetchEnrollmentList,
  fetchEnrollmentSummaryList,
  invalidateEnrollmentReads,
} from "@/shared/api/enrollments";
import { fetchLatestBuild } from "@/shared/course-build/latestBuild";
import { fetchRelease } from "@/features/learner-home/api";

const api = vi.hoisted(() => ({ fetch: vi.fn(), session: vi.fn() }));
vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: api.fetch, getSession: api.session };
});

beforeEach(() => {
  api.fetch.mockReset();
  api.session.mockReset();
  api.session.mockReturnValue({ user: { id: "u1" }, tenant: { id: "t1" } });
  resetReadCacheForTests();
  setReadCacheEnabledForTests(true);
});

afterEach(() => {
  resetReadCacheForTests();
  vi.useRealTimers();
});

describe("shared API read cache", () => {
  it("shares one in-flight request and serves the cached value within the TTL", async () => {
    let release: (value: unknown) => void = () => undefined;
    api.fetch.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = resolve;
        }),
    );

    const first = cachedRead<{ value: number }>("/me/streak");
    const second = cachedRead<{ value: number }>("/me/streak");
    expect(api.fetch).toHaveBeenCalledTimes(1);

    release({ value: 7 });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { value: 7 },
      { value: 7 },
    ]);

    await expect(cachedRead("/me/streak")).resolves.toEqual({ value: 7 });
    expect(api.fetch).toHaveBeenCalledTimes(1);
  });

  it("keys entries by account and tenant, bypasses with force, and invalidates by prefix", async () => {
    api.fetch
      .mockResolvedValueOnce("first")
      .mockResolvedValueOnce("second")
      .mockResolvedValueOnce("forced")
      .mockResolvedValueOnce("refetched");

    expect(await cachedRead("/goals?limit=100")).toBe("first");
    api.session.mockReturnValue({ user: { id: "u2" }, tenant: { id: "t1" } });
    expect(await cachedRead("/goals?limit=100")).toBe("second");

    api.session.mockReturnValue({ user: { id: "u1" }, tenant: { id: "t1" } });
    expect(await cachedRead("/goals?limit=100", { force: true })).toBe("forced");
    expect(await cachedRead("/goals?limit=100")).toBe("forced");

    invalidateCachedReads("/goals");
    expect(await cachedRead("/goals?limit=100")).toBe("refetched");
  });

  it("seeds the plain enrollment list from the learner summary read and invalidates on enrollment", async () => {
    const row = { id: "e1", course_id: "c1", release_id: "r1", status: "active" };
    api.fetch.mockResolvedValueOnce({ items: [row], next_cursor: null });

    const summaries = await fetchEnrollmentSummaryList(100);
    expect(api.fetch).toHaveBeenCalledWith("/enrollments?summary=true&limit=100");

    const list = await fetchEnrollmentList(100);
    expect(list.items).toEqual(summaries.items);
    expect(api.fetch).toHaveBeenCalledTimes(1);

    api.fetch.mockResolvedValueOnce({ items: [], next_cursor: null });
    invalidateEnrollmentReads();
    const afterEnroll = await fetchEnrollmentList(100);
    expect(afterEnroll.items).toEqual([]);
    expect(api.fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps a release read once for the session, past the default TTL", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    api.fetch.mockResolvedValue({ id: "r1" });

    await fetchRelease("r1");
    vi.setSystemTime(new Date("2026-01-01T00:05:00Z"));
    await fetchRelease("r1");

    expect(api.fetch).toHaveBeenCalledTimes(1);
    expect(api.fetch).toHaveBeenCalledWith("/releases/r1");
  });

  it("dedupes the latest-build lookup shared by the studio entry and build pill", async () => {
    api.fetch.mockResolvedValue({ build: { id: "task-1" } });

    const [entry, pill] = await Promise.all([
      fetchLatestBuild("c1"),
      fetchLatestBuild("c1"),
    ]);
    expect(entry.build?.id).toBe("task-1");
    expect(pill.build?.id).toBe("task-1");
    await expect(fetchLatestBuild("c1")).resolves.toEqual({ build: { id: "task-1" } });
    expect(api.fetch).toHaveBeenCalledTimes(1);
    expect(api.fetch).toHaveBeenCalledWith("/agent/courses/c1/build");
  });
});
