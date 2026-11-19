import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ redirect }));

import StudioPage from "@/app/(create)/create/page";
import StudioPathsPage from "@/app/(create)/create/paths/page";

describe("the old Studio addresses", () => {
  beforeEach(() => redirect.mockReset());

  it("sends /create to My Courses and keeps the create flag", async () => {
    await StudioPage({ searchParams: Promise.resolve({}) });
    expect(redirect).toHaveBeenLastCalledWith("/learn/courses");
    await StudioPage({ searchParams: Promise.resolve({ new: "1" }) });
    expect(redirect).toHaveBeenLastCalledWith("/learn/courses?new=1");
  });

  it("sends /create/paths to My Paths", () => {
    StudioPathsPage();
    expect(redirect).toHaveBeenCalledWith("/learn/paths");
  });
});