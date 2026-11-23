import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AgentSettingsSection from "@/features/settings/sections/AgentSettingsSection";
import { ApiError } from "@/shared/api/errors";
import type {
  AgentKeyStatus,
  AgentLimits,
  AgentSettings,
  AgentSettingsApi,
} from "@/lib/agent-settings";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options
        ? key.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

function settings(overrides: Partial<AgentSettings> = {}): AgentSettings {
  return {
    agent_enabled: false,
    can_manage_limits: false,
    provider: "openai",
    model: "gpt-4.1-mini",
    key: { configured: false, last4: null, provider: null, updated_at: null },
    limits: { daily_usd: 5, daily_tokens: 100_000, monthly_usd: null },
    usage_today: { date: "2026-11-23", usd: 1.25, tokens: 4200, turns: 7 },
    key_source: "platform",
    ...overrides,
  };
}

function fakeApi(overrides: Partial<AgentSettingsApi> = {}): AgentSettingsApi {
  return {
    load: vi.fn(async () => settings()),
    saveSelection: vi.fn(async () => settings()),
    saveKey: vi.fn(async (): Promise<AgentKeyStatus> => ({
      configured: true,
      last4: "9f3a",
      provider: "openai",
      updated_at: "2026-11-23T10:00:00Z",
    })),
    removeKey: vi.fn(async () => undefined),
    testConnection: vi.fn(async () => ({ ok: true })),
    saveLimits: vi.fn(async (limits: AgentLimits) => limits),
    ...overrides,
  };
}

function renderPage(api: AgentSettingsApi) {
  return render(<AgentSettingsSection api={api} />);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("agent settings page", () => {
  it("shows the saved provider, model and today's usage, and says the agent is off", async () => {
    renderPage(fakeApi());

    expect(await screen.findByLabelText("Provider")).toHaveValue("openai");
    expect(screen.getByLabelText("Model")).toHaveValue("gpt-4.1-mini");
    expect(screen.getByText("The agent is switched off right now")).toBeInTheDocument();
    expect(screen.getAllByText(/1[.,]25/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/4[.,]200/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("7").length).toBeGreaterThan(0);
  });

  it("saves a key, then removes it from the DOM down to the last four characters", async () => {
    const api = fakeApi();
    renderPage(api);
    const secret = "sk-test-1234567890abcdef";

    const input = await screen.findByLabelText(/Paste your OpenAI key/);
    fireEvent.change(input, { target: { value: secret } });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));

    await waitFor(() => expect(api.saveKey).toHaveBeenCalledTimes(1));
    expect(api.saveKey).toHaveBeenCalledWith({
      provider: "openai",
      model: "gpt-4.1-mini",
      api_key: secret,
    });

    expect(await screen.findByText(/•••• •••• •••• 9f3a/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(secret);
    expect(document.body.innerHTML).not.toContain(secret);
    expect(screen.queryByLabelText(/Paste your OpenAI key/)).not.toBeInTheDocument();
  });

  it("redacts the typed key when the server rejects the save", async () => {
    const secret = "sk-live-abcdef1234567890";
    const api = fakeApi({
      saveKey: vi.fn(async () => {
        throw new Error(`invalid api key: ${secret}`);
      }),
    });
    renderPage(api);

    const input = await screen.findByLabelText(/Paste your OpenAI key/);
    fireEvent.change(input, { target: { value: secret } });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("••••");
    expect(alert.textContent).not.toContain(secret);
    expect(screen.queryByText(new RegExp(secret))).toBeNull();
  });

  it("keeps the limits form away from non-admins", async () => {
    renderPage(fakeApi());
    await screen.findByLabelText("Provider");
    expect(screen.queryByText("Spend limits")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save caps" })).toBeNull();
  });

  it("lets an admin change the daily cap and discards the draft", async () => {
    const api = fakeApi({
      load: vi.fn(async () => settings({ can_manage_limits: true })),
    });
    renderPage(api);

    const field = await screen.findByLabelText("Daily spend (USD)");
    fireEvent.change(field, { target: { value: "7.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save caps" }));

    await waitFor(() => expect(api.saveLimits).toHaveBeenCalledTimes(1));
    expect(api.saveLimits).toHaveBeenCalledWith({
      daily_usd: 7.5,
      daily_tokens: 100_000,
      monthly_usd: null,
    });
  });

  it("refuses a zero cap and says where the platform default comes from", async () => {
    const api = fakeApi({
      load: vi.fn(async () => settings({ can_manage_limits: true })),
    });
    renderPage(api);

    const field = await screen.findByLabelText("Daily spend (USD)");
    fireEvent.change(field, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save caps" }));

    expect(
      await screen.findByText("Enter a number greater than zero, or leave it empty to inherit."),
    ).toBeInTheDocument();
    expect(api.saveLimits).not.toHaveBeenCalled();
  });

  it("turns a rate-limited connection test into a plain wait message", async () => {
    const api = fakeApi({
      load: vi.fn(async () =>
        settings({
          key: {
            configured: true,
            last4: "9f3a",
            provider: "openai",
            updated_at: "2026-11-23T10:00:00Z",
          },
        }),
      ),
      testConnection: vi.fn(async () => {
        throw new ApiError({
          code: "http_429",
          message: "rate limited",
          retryable: true,
          scope: "settings",
          status: 429,
        });
      }),
    });
    renderPage(api);
    await screen.findByLabelText("Provider");

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    expect(
      await screen.findByText("Too many connection tests. Wait a minute and try again."),
    ).toBeInTheDocument();
  });

  it("asks before removing a saved key", async () => {
    const api = fakeApi({
      load: vi.fn(async () =>
        settings({
          key: {
            configured: true,
            last4: "9f3a",
            provider: "openai",
            updated_at: "2026-11-23T10:00:00Z",
          },
        }),
      ),
    });
    renderPage(api);

    fireEvent.click(await screen.findByRole("button", { name: "Remove key" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove key" }));

    await waitFor(() => expect(api.removeKey).toHaveBeenCalledWith("openai"));
  });

  it("offers a retry when the page cannot load", async () => {
    const load = vi
      .fn<AgentSettingsApi["load"]>()
      .mockRejectedValueOnce(new ApiError({
        code: "http_500",
        message: "boom",
        retryable: true,
        scope: "settings",
        status: 500,
      }))
      .mockResolvedValueOnce(settings());
    renderPage(fakeApi({ load }));

    expect(await screen.findByText("Could not load the agent settings")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Provider")).toHaveValue("openai");
    expect(load).toHaveBeenCalledTimes(2);
  });
});
