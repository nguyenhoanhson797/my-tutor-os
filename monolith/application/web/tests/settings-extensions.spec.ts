import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  saveUiPreferences: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  apiUrl: (url: string) => url,
  apiFetch: (...args: unknown[]) => mocks.fetch(...args),
}));
vi.mock("@/lib/ui-preferences", () => ({
  saveUiPreferences: (...args: unknown[]) => mocks.saveUiPreferences(...args),
}));

import { applyExtensionPayload } from "@/lib/settings-extensions";

const response = (status: number, body: unknown = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.saveUiPreferences.mockReset();
});

describe("the UI preferences extension", () => {
  const prefs = { theme: "night", color_mode: "dark", language: "vi" };

  it("writes to the legacy service when it exists, and does not touch the account route", async () => {
    mocks.fetch.mockResolvedValue(response(200));

    await expect(applyExtensionPayload("ui", prefs)).resolves.toBe("server");
    expect(mocks.fetch).toHaveBeenCalledWith(
      "/api/settings/ui",
      expect.objectContaining({ method: "PUT" }),
    );
    expect(mocks.saveUiPreferences).not.toHaveBeenCalled();
  });

  it("saves to the account when the legacy service is absent", async () => {
    mocks.fetch.mockResolvedValue(response(404));
    mocks.saveUiPreferences.mockResolvedValue("server");

    await expect(applyExtensionPayload("ui", prefs)).resolves.toBe("server");
    expect(mocks.saveUiPreferences).toHaveBeenCalledWith(prefs);
  });

  it("keeps the choice on the device when neither service has a home for it", async () => {
    mocks.fetch.mockResolvedValue(response(404));
    mocks.saveUiPreferences.mockResolvedValue("absent");

    await expect(applyExtensionPayload("ui", prefs)).resolves.toBe("local");
  });

  it("still fails loudly for any other extension without a service", async () => {
    mocks.fetch.mockResolvedValue(response(404));

    await expect(applyExtensionPayload("tools", prefs)).rejects.toThrow("tools: HTTP 404");
  });
});
