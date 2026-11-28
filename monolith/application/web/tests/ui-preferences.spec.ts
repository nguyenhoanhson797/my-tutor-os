import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ platformFetch: vi.fn() }));

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, platformFetch: (...args: unknown[]) => mocks.platformFetch(...args) };
});

import { PlatformApiError } from "@/shared/api/platform";
import { loadUiPreferences, saveUiPreferences } from "@/lib/ui-preferences";

function failure(status: number) {
  return new PlatformApiError(status, {
    code: "unavailable",
    message: "unavailable",
    details: {},
    request_id: "r1",
  });
}

beforeEach(() => {
  mocks.platformFetch.mockReset();
});

describe("loadUiPreferences", () => {
  it("reads the signed-in account's copy from the product API", async () => {
    mocks.platformFetch.mockResolvedValue({
      preferences: { theme: "night", language: "vi", color_mode: "dark" },
    });

    await expect(loadUiPreferences()).resolves.toEqual({
      theme: "night",
      language: "vi",
      color_mode: "dark",
    });
    expect(mocks.platformFetch).toHaveBeenCalledWith("/ui/preferences");
  });

  it("returns null when the account never saved, so the device values stand", async () => {
    mocks.platformFetch.mockResolvedValue({ preferences: null });
    await expect(loadUiPreferences()).resolves.toBeNull();
  });

  it("returns null when the route or the session is absent instead of failing the page", async () => {
    mocks.platformFetch.mockRejectedValue(failure(404));
    await expect(loadUiPreferences()).resolves.toBeNull();

    mocks.platformFetch.mockRejectedValue(new Error("network down"));
    await expect(loadUiPreferences()).resolves.toBeNull();
  });
});

describe("saveUiPreferences", () => {
  const prefs = { theme: "night", color_mode: "dark", language: "vi" };

  it("writes the account's copy and reports a server save", async () => {
    mocks.platformFetch.mockResolvedValue({ preferences: prefs });

    await expect(saveUiPreferences(prefs)).resolves.toBe("server");
    expect(mocks.platformFetch).toHaveBeenCalledWith("/ui/preferences", {
      method: "PUT",
      body: prefs,
    });
  });

  it("reports 'absent' for a backend without the route or a signed-out caller", async () => {
    mocks.platformFetch.mockRejectedValue(failure(404));
    await expect(saveUiPreferences(prefs)).resolves.toBe("absent");

    mocks.platformFetch.mockRejectedValue(failure(401));
    await expect(saveUiPreferences(prefs)).resolves.toBe("absent");
  });

  it("does not swallow a real failure, so the page never claims a save", async () => {
    mocks.platformFetch.mockRejectedValue(failure(500));
    await expect(saveUiPreferences(prefs)).rejects.toBeInstanceOf(PlatformApiError);
  });
});
