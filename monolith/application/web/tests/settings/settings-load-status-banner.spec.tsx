import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { SettingsLoadStatusBanner } from "@/features/settings/components/SettingsLoadStatusBanner";
import { SettingsProvider } from "@/features/settings/store/SettingsStore";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  pathname: "/settings/llm",
  router: { push: vi.fn() },
}));

vi.mock("@/lib/api", () => ({
  apiUrl: (url: string) => url,
  apiFetch: (...args: unknown[]) => mocks.fetch(...args),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  usePathname: () => mocks.pathname,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/context/AppShellContext", () => ({
  useAppShell: () => ({
    codeBlockTheme: "github",
    codeBlockShowLineNumbers: true,
    codeBlockWrapLongLines: false,
    setCodeBlockTheme: vi.fn(),
    setCodeBlockShowLineNumbers: vi.fn(),
    setCodeBlockWrapLongLines: vi.fn(),
  }),
}));
vi.mock("@/lib/llm-options", () => ({ invalidateLLMOptionsCache: vi.fn() }));

const BANNER = "Settings are not available on this deployment yet.";

function settingsAnswers(status: number) {
  mocks.fetch.mockImplementation(async (url: string) => {
    if (url === "/api/settings") return { ok: false, status, json: async () => ({}) };
    return { ok: false, status: 404, json: async () => ({}) };
  });
}

async function mountSettled(expectStatusCall = true) {
  render(
    <SettingsProvider>
      <SettingsLoadStatusBanner />
    </SettingsProvider>,
  );
  // The loading row disappears once the load has settled either way.
  await waitFor(() => expect(screen.queryByText("Loading settings…")).toBeNull());
  if (expectStatusCall)
    await waitFor(() =>
      expect(mocks.fetch).toHaveBeenCalledWith("/api/system/status"),
    );
}

beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.pathname = "/settings/llm";
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

it("a deployment without the legacy settings service (404) shows no banner", async () => {
  settingsAnswers(404);
  await mountSettled(false);
  expect(screen.queryByText(BANNER)).toBeNull();
  expect(mocks.fetch).not.toHaveBeenCalledWith("/api/system/status");
});

it("a failing settings service (500) shows the banner with Retry", async () => {
  settingsAnswers(500);
  await mountSettled();
  expect(await screen.findByText(BANNER)).toBeTruthy();
  expect(screen.getByRole("button", { name: /Retry/ })).toBeTruthy();
});

it("the AI agent page never shows the banner, even when the legacy load fails", async () => {
  mocks.pathname = "/settings/agent";
  settingsAnswers(500);
  await mountSettled();
  expect(screen.queryByText(BANNER)).toBeNull();
});
