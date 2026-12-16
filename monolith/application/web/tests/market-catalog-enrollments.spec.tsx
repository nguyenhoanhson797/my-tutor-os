import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCatalogEnrollments } from "@/features/market/useCatalogEnrollments";
import { resetReadCacheForTests } from "@/shared/api/reads";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const api = vi.hoisted(() => ({ fetch: vi.fn(), session: vi.fn() }));
vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: api.fetch, loadSession: api.session };
});

beforeEach(() => {
  api.fetch.mockReset();
  api.session.mockReset();
  api.session.mockResolvedValue({ user: { id: "u1" }, tenant: { id: "t1" } });
  resetReadCacheForTests();
});

afterEach(() => {
  resetReadCacheForTests();
});

describe("useCatalogEnrollments read control", () => {
  it("skips the plain enrollment list when the caller only needs the enroll action", async () => {
    const { result } = renderHook(() => useCatalogEnrollments({ loadList: false }));
    await waitFor(() => expect(result.current.signedIn).toBe(true));
    expect(api.fetch).not.toHaveBeenCalled();
  });

  it("reads the plain enrollment list by default for catalog surfaces", async () => {
    api.fetch.mockResolvedValue({
      items: [{ id: "e1", course_id: "c1", release_id: "r1", status: "active" }],
      next_cursor: null,
    });
    const { result } = renderHook(() => useCatalogEnrollments());
    await waitFor(() => expect(result.current.enrolledByRelease.get("r1")).toBe("e1"));
    expect(api.fetch).toHaveBeenCalledWith("/enrollments?limit=100");
  });
});
