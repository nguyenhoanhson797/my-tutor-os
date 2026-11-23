import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PlatformApiError, platformFetch } from "@/shared/api/platform";
import AgentSettingsSection from "@/features/settings/sections/AgentSettingsSection";

// The screen against a mocked agent API. The named failures: a key typed into
// the form must never come back into the DOM after submission, and the
// agent-off state must read as a banner, not an error toast.

vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: vi.fn() };
});

const SETTINGS = {
  configured: true,
  provider: "openai",
  model: "gpt-4.1-mini",
  base_url: null,
  key_source: "user",
  key_last4: "b3f9",
  key_updated_at: "2026-11-23T10:00:00Z",
  prices: { in_per_mtok: 0.15, out_per_mtok: 0.6, source: "table" },
  limits: {
    global: { daily_usd: 15, monthly_usd: 200, source: "env" },
    tenant: { daily_usd: 10, monthly_usd: 120, source: "tenant" },
    user: { daily_usd: 1, daily_tokens: 400000, source: "default" },
  },
  allow_platform_key: false,
  agent_enabled: false,
  permissions: { can_edit_settings: false, can_write_workspace_key: false },
};

const USAGE = {
  timezone: "Asia/Ho_Chi_Minh",
  today: { usd: 0.21, tokens: 18400, turns: 7 },
  month: { usd: 1.4, tokens: 121000, turns: 42 },
  caps: { user_daily_usd: 1, tenant_daily_usd: 10, global_daily_usd: 15, global_monthly_usd: 200 },
  by_billing: { platform: 0.18, byok: 0.03 },
};

function mockApi(settings: typeof SETTINGS = SETTINGS) {
  vi.mocked(platformFetch).mockImplementation(async (path: string) => {
    if (path.startsWith("/agent/settings?") || path === "/agent/settings") return settings as never;
    if (path.startsWith("/agent/usage")) return USAGE as never;
    throw new Error(`unexpected ${path}`);
  });
}

beforeEach(() => {
  vi.mocked(platformFetch).mockReset();
});

afterEach(() => cleanup());

it("reads settings and usage, shows only the last four characters of the key", async () => {
  mockApi();
  render(<AgentSettingsSection />);
  expect(await screen.findByText("AI agent")).toBeTruthy();
  expect(screen.getByText("••••b3f9")).toBeTruthy();
  expect(platformFetch).toHaveBeenCalledWith("/agent/settings");
  expect(platformFetch).toHaveBeenCalledWith(expect.stringMatching(/^\/agent\/usage\?tz=/));
});

it("renders the agent-off state as a banner and still allows saving a key", async () => {
  mockApi();
  render(<AgentSettingsSection />);
  expect(await screen.findByText("The agent is switched off right now")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByLabelText(/Paste your openai key/)).toBeTruthy();
});

it("never brings the typed key back into the DOM after a refused save", async () => {
  const sentinel = "sk-sentinel-0123456789";
  mockApi();
  vi.mocked(platformFetch).mockImplementation(async (path: string) => {
    if (path === "/agent/settings") return SETTINGS as never;
    if (path.startsWith("/agent/usage")) return USAGE as never;
    throw new PlatformApiError(503, {
      code: "provider_unavailable",
      message: "The agent is disabled.",
      details: { reason: "disabled" },
      request_id: "req-1",
    });
  });
  render(<AgentSettingsSection />);
  const input = (await screen.findByLabelText(/Paste your openai key/)) as HTMLInputElement;
  fireEvent.change(input, { target: { value: sentinel } });
  fireEvent.click(screen.getByRole("button", { name: "Replace key" }));

  await waitFor(() => expect(input.value).toBe(""));
  expect(document.body.textContent).not.toContain(sentinel);
  expect(document.body.innerHTML).not.toContain(sentinel);
});

it("offers Remove only for the caller's own key", async () => {
  mockApi();
  render(<AgentSettingsSection />);
  expect(await screen.findByRole("button", { name: "Remove key" })).toBeTruthy();
  cleanup();

  mockApi({ ...SETTINGS, key_source: "workspace", key_last4: "aa11" });
  render(<AgentSettingsSection />);
  expect(await screen.findByText("The workspace key is answering turns.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Remove key" })).toBeNull();
});

