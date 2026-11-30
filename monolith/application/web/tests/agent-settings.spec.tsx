import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AgentSettingsSection from "@/features/settings/sections/AgentSettingsSection";
import { PlatformApiError } from "@/shared/api/platform";
import type {
  AgentKeyStatus,
  AgentSettings,
  AgentSettingsApi,
  AgentUsage,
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
    configured: false,
    provider: "openai",
    model: "gpt-4.1-mini",
    base_url: null,
    base_url_override: null,
    base_url_source: "none",
    key_source: "platform",
    key_last4: null,
    key_updated_at: null,
    prices: null,
    limits: {
      global: { daily_usd: 15, monthly_usd: 200, source: "env" },
      tenant: { daily_usd: 5, monthly_usd: null, source: "tenant" },
      user: { daily_usd: 1, daily_tokens: 100_000, source: "default" },
      run: {
        resolved: {
          chat: {
            values: {
              max_output_tokens: 5000,
              max_tool_calls: 40,
              seconds: 180,
              max_total_tokens: 60000,
              message_max_chars: 8000,
              context_max_chars: 12000,
            },
            sources: {
              max_output_tokens: "default",
              max_tool_calls: "default",
              seconds: "default",
              max_total_tokens: "default",
              message_max_chars: "default",
              context_max_chars: "default",
            },
          },
          build: {
            values: {
              max_output_tokens: 16000,
              max_tool_calls: 40,
              seconds: 300,
              max_total_tokens: 120000,
              message_max_chars: 16000,
              context_max_chars: 12000,
            },
            sources: {
              max_output_tokens: "default",
              max_tool_calls: "default",
              seconds: "default",
              max_total_tokens: "default",
              message_max_chars: "default",
              context_max_chars: "default",
            },
          },
        },
        kinds: { chat: ["home_chat"], build: ["builder_chat"] },
        ceilings: {
          max_output_tokens: 32000,
          max_tool_calls: 100,
          seconds: 600,
          max_total_tokens: 200000,
          message_max_chars: 32000,
          context_max_chars: 200000,
        },
        tenant: {},
        user: {},
        user_applies: true,
        daily_tasks: { value: 20, source: "default", ceiling: 200, tenant: null, user: null },
      },
    },
    allow_platform_key: true,
    agent_enabled: false,
    permissions: { can_edit_settings: true, can_write_workspace_key: true },
    providers: [
      {
        id: "openai",
        label: "OpenAI",
        models: ["gpt-4.1-mini", "gpt-4.1"],
        default_base_url: "https://api.openai.com/v1",
      },
      {
        id: "anthropic",
        label: "Anthropic",
        models: ["claude-sonnet-4-5"],
        default_base_url: "https://api.anthropic.com/v1",
      },
    ],
    ...overrides,
  };
}

function usage(overrides: Partial<AgentUsage> = {}): AgentUsage {
  return {
    timezone: "Asia/Ho_Chi_Minh",
    today: { usd: 1.25, tokens: 4200, turns: 7 },
    month: { usd: 4.5, tokens: 121_000, turns: 42 },
    caps: { user_daily_usd: 1, tenant_daily_usd: 5, global_daily_usd: 15 },
    by_billing: { platform: 0.18, byok: 0.03 },
    ...overrides,
  };
}

function fakeApi(overrides: Partial<AgentSettingsApi> = {}) {
  const state = { settings: settings() };
  const api: AgentSettingsApi = {
    load: vi.fn(async () => state.settings),
    saveSettings: vi.fn(async (input) => {
      const hasBaseUrl = "base_url" in input;
      const run = state.settings.limits.run;
      let nextRun = run;
      if (run && (input.limits?.run?.user || input.limits?.daily_tasks?.user !== undefined)) {
        const user = { ...run.user };
        const runUser = (input.limits?.run?.user ?? {}) as Record<string, number | null>;
        for (const [name, value] of Object.entries(runUser)) {
          if (value === null) delete user[name];
          else user[name] = value;
        }
        const daily = input.limits?.daily_tasks?.user;
        nextRun = {
          ...run,
          user,
          daily_tasks:
            daily === undefined ? run.daily_tasks : { ...run.daily_tasks, user: daily },
        };
      }
      state.settings = settings({
        ...state.settings,
        provider: input.provider,
        model: input.model,
        ...(hasBaseUrl
          ? {
              base_url_override: input.base_url ?? null,
              base_url: input.base_url ?? null,
              base_url_source: input.base_url ? "workspace" : "none",
            }
          : {}),
        limits: {
          ...state.settings.limits,
          ...(input.limits?.tenant ? { tenant: input.limits.tenant } : {}),
          ...(nextRun ? { run: nextRun } : {}),
        },
      });
      return state.settings;
    }),
    saveKey: vi.fn(async (): Promise<AgentKeyStatus> => {
      state.settings = settings({
        ...state.settings,
        configured: true,
        key_source: "user",
        key_last4: "9f3a",
        key_updated_at: "2026-11-23T10:00:00Z",
      });
      return {
        scope: "user",
        provider: "openai",
        last4: "9f3a",
        updated_at: "2026-11-23T10:00:00Z",
      };
    }),
    removeKey: vi.fn(async () => undefined),
    testConnection: vi.fn(async () => ({ ok: true, latency_ms: 320 })),
    loadUsage: vi.fn(async () => usage()),
    loadBackends: vi.fn(async () => []),
    ...overrides,
  };
  return { api, state };
}

function renderPage(api: AgentSettingsApi) {
  return render(<AgentSettingsSection api={api} />);
}

/** The server's permission answer for a caller who may not edit settings. */
function readOnly(overrides: Partial<AgentSettings> = {}) {
  return fakeApi({
    load: vi.fn(async () =>
      settings({
        permissions: { can_edit_settings: false, can_write_workspace_key: false },
        ...overrides,
      }),
    ),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("agent settings page", () => {
  it("shows the saved provider, model and today's usage, and says the agent is off", async () => {
    renderPage(fakeApi().api);

    expect(await screen.findByLabelText("Provider")).toHaveValue("openai");
    expect(screen.getByLabelText("Model")).toHaveValue("gpt-4.1-mini");
    expect(screen.getByText("The agent is switched off right now")).toBeInTheDocument();
    expect(screen.getAllByText(/1[.,]25/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/4[.,]200/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("7").length).toBeGreaterThan(0);
    expect(screen.getByText("Paid by your key")).toBeInTheDocument();
  });

  it("keeps the key card and endpoint neutral before a provider is chosen", async () => {
    const { api } = fakeApi({
      load: vi.fn(async () =>
        settings({ provider: null, model: null, configured: false, prices: null }),
      ),
    });
    renderPage(api);

    expect(await screen.findByText("No key saved yet")).toBeInTheDocument();
    expect(screen.getByLabelText("Paste your API key")).toBeInTheDocument();
    // An empty provider is not named "Not set" in the copy, and the endpoint
    // field offers a real example instead.
    expect(screen.queryByText(/Not set/)).toBeNull();
    expect(screen.getByLabelText("Base URL")).toHaveAttribute(
      "placeholder",
      "https://api.example.com/v1",
    );
  });

  it("saves a key, then removes it from the DOM down to the last four characters", async () => {
    const { api } = fakeApi();
    renderPage(api);
    const secret = "sk-test-1234567890abcdef";

    const input = await screen.findByLabelText(/Paste your OpenAI key/);
    fireEvent.change(input, { target: { value: secret } });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));

    await waitFor(() => expect(api.saveKey).toHaveBeenCalledTimes(1));
    expect(api.saveKey).toHaveBeenCalledWith({
      scope: "user",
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
    const { api } = fakeApi();
    (api.saveKey as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      throw new PlatformApiError(422, {
        code: "validation_error",
        message: `invalid api key: ${secret}`,
        details: { fields: { api_key: "invalid" } },
        request_id: "r1",
      });
    });
    renderPage(api);

    const input = await screen.findByLabelText(/Paste your OpenAI key/);
    fireEvent.change(input, { target: { value: secret } });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));

    const alerts = await screen.findAllByRole("alert");
    const alert = alerts.find((entry) => entry.textContent?.includes("••••"));
    expect(alert?.textContent ?? "").not.toContain(secret);
    expect(screen.queryByText(new RegExp(secret))).toBeNull();
    // A refused value is cleared before the next paint, so it cannot linger.
    expect(screen.getByLabelText(/Paste your OpenAI key/)).toHaveValue("");
  });

  it("tests only the resolved key, never an unsaved one", async () => {
    const first = renderPage(fakeApi({ load: vi.fn(async () => settings({ agent_enabled: true })) }).api);
    await screen.findByLabelText("Provider");
    expect(screen.getByRole("button", { name: "Test connection" })).toBeDisabled();
    first.unmount();

    const { api: savedApi } = fakeApi({
      load: vi.fn(async () =>
        settings({
          configured: true,
          key_source: "workspace",
          key_last4: "b3f9",
          key_updated_at: "2026-11-23T10:00:00Z",
          agent_enabled: true,
        }),
      ),
    });
    renderPage(savedApi);
    fireEvent.click(await screen.findByRole("button", { name: "Test connection" }));

    await waitFor(() => expect(savedApi.testConnection).toHaveBeenCalledTimes(1));
    // No argument at all: the route tests the resolved credential, so the page
    // never sends a provider, model or key to it.
    expect(
      (savedApi.testConnection as unknown as { mock: { calls: unknown[][] } }).mock.calls[0],
    ).toEqual([]);
  });

  it("waits for an administrator before offering the connection test", async () => {
    const { api } = fakeApi({
      load: vi.fn(async () =>
        settings({
          configured: true,
          key_source: "user",
          key_last4: "9f3a",
          key_updated_at: "2026-11-23T10:00:00Z",
        }),
      ),
    });
    renderPage(api);

    expect(await screen.findByRole("button", { name: "Test connection" })).toBeDisabled();
    expect(
      screen.getByText("An administrator has to turn the agent on before a key can be tested."),
    ).toBeInTheDocument();
  });

  it("reads the admin gate from the server's permissions, not the session role", async () => {
    renderPage(readOnly().api);

    await screen.findByLabelText("Provider");
    expect(screen.getByLabelText("Provider")).toBeDisabled();
    expect(screen.getByLabelText("Model")).toHaveAttribute("readonly");
    // Caps stay visible, with the values and the reason, but not the form.
    expect(screen.getByRole("heading", { name: "Spend limits" })).toBeInTheDocument();
    expect(screen.getByText("Only a workspace administrator can change these caps.")).toBeVisible();
    expect(screen.getByLabelText("Daily spend (USD)")).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Save caps" })).toBeNull();
    expect(screen.getByLabelText(/Paste your OpenAI key/)).toBeInTheDocument();
  });

  it("keeps a member's own key and run limits open while workspace controls stay gated", async () => {
    // The server allows a member's key (scope=user) and their own limits
    // (limits.run.user); gating these on can_edit_settings would remove BYOK.
    // This pins the split so a future security fix cannot quietly take it away.
    renderPage(readOnly().api);
    await screen.findByLabelText("Provider");

    expect(screen.getByLabelText(/Paste your OpenAI key/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save key" })).toBeInTheDocument();
    const outputTokens = screen.getByLabelText(/Output tokens per call/);
    expect(outputTokens).not.toHaveAttribute("readonly");
    expect(outputTokens).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Save limits" })).toBeInTheDocument();

    // Workspace-scoped: endpoint and caps stay behind can_edit_settings.
    expect(screen.getByLabelText("Provider")).toBeDisabled();
    expect(screen.getByLabelText("Daily spend (USD)")).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Save caps" })).toBeNull();
  });

  it("lets an admin change the workspace daily cap", async () => {
    const { api } = fakeApi();
    renderPage(api);

    const field = await screen.findByLabelText("Daily spend (USD)");
    fireEvent.change(field, { target: { value: "7.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save caps" }));

    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
    expect(api.saveSettings).toHaveBeenCalledWith({
      provider: "openai",
      model: "gpt-4.1-mini",
      limits: {
        // The tenant layer only, and only the fields the route accepts.
        tenant: { daily_usd: 7.5, monthly_usd: null },
      },
    });
    const body = (api.saveSettings as unknown as { mock: { calls: unknown[][] } }).mock
      .calls[0][0] as { limits: Record<string, unknown> };
    expect(Object.keys(body.limits)).toEqual(["tenant"]);
  });

  it("shows the member caps read-only and never sends them", async () => {
    const { api } = fakeApi();
    renderPage(api);

    await screen.findByText("Member limits");
    expect(
      screen.getByText("Per-member caps come from the deployment configuration and cannot be changed here."),
    ).toBeVisible();
    expect(screen.queryByLabelText("Daily spend per member (USD)")).toBeNull();
    expect(screen.queryByLabelText("Daily tokens per member")).toBeNull();
    expect(screen.getByText("$1.00 per day")).toBeInTheDocument();
    expect(screen.getByText("100,000 tokens per day")).toBeInTheDocument();
  });

  it("sends the pair the route requires, and never the resolved base URL", async () => {
    const { api } = fakeApi({
      load: vi.fn(async () =>
        settings({ base_url: "http://localhost:8001/v1", provider: "openai" }),
      ),
    });
    renderPage(api);

    const modelField = await screen.findByLabelText("Model");
    fireEvent.change(modelField, { target: { value: "gpt-5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save provider and model" }));

    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
    // `provider` and `model` are both required by main's SettingsInput, so a
    // model-only edit still sends the provider; `base_url` is never sent.
    expect(api.saveSettings).toHaveBeenCalledWith({ provider: "openai", model: "gpt-5" });
    const body = (api.saveSettings as unknown as { mock: { calls: unknown[][] } }).mock
      .calls[0][0] as Record<string, unknown>;
    expect(body).not.toHaveProperty("base_url");
  });

  it("refuses to save an empty model instead of sending null", async () => {
    const { api } = fakeApi();
    renderPage(api);

    const modelField = await screen.findByLabelText("Model");
    fireEvent.change(modelField, { target: { value: "" } });

    expect(await screen.findByText("Enter a model name before saving.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save provider and model" })).toBeDisabled();
    expect(api.saveSettings).not.toHaveBeenCalled();
  });

  describe("price notice", () => {
    const unknownPrice = "The model price is unknown, so USD caps cannot be checked yet.";
    const fallbackPrice = "This model uses fallback pricing, so USD caps are approximate.";

    it("waits for a saved model before it says the price is unknown", async () => {
      const { api } = fakeApi({
        load: vi.fn(async () => settings({ model: null, prices: null })),
      });
      renderPage(api);

      await screen.findByLabelText("Provider");
      expect(screen.queryByText(unknownPrice)).toBeNull();
    });

    it("warns that the saved model has no known price", async () => {
      renderPage(fakeApi().api);

      expect(await screen.findByText(unknownPrice)).toBeInTheDocument();
    });

    it("keeps the fallback-pricing note for a saved model only", async () => {
      const prices = { in_per_mtok: 1, out_per_mtok: 2, source: "env" };
      const first = renderPage(
        fakeApi({ load: vi.fn(async () => settings({ model: null, prices })) }).api,
      );
      await screen.findByLabelText("Provider");
      expect(screen.queryByText(fallbackPrice)).toBeNull();
      first.unmount();

      renderPage(fakeApi({ load: vi.fn(async () => settings({ prices })) }).api);
      expect(await screen.findByText(fallbackPrice)).toBeInTheDocument();
    });
  });

  describe("Base URL", () => {
    const compatProviders = [
      { id: "openai", label: "OpenAI", models: ["gpt-4.1-mini"] },
      { id: "openai-compatible", label: "OpenAI-compatible endpoint", models: [] },
    ];

    it("blocks saving an OpenAI-compatible provider until an endpoint is entered", async () => {
      const { api } = fakeApi({
        load: vi.fn(async () => settings({ providers: compatProviders })),
      });
      renderPage(api);

      fireEvent.change(await screen.findByLabelText("Provider"), {
        target: { value: "openai-compatible" },
      });
      fireEvent.change(screen.getByLabelText("Model"), { target: { value: "llama-3.3" } });

      const save = screen.getByRole("button", { name: "Save provider and model" });
      expect(save).toBeDisabled();
      // Nothing red until the field has been visited; the hint still says what is needed.
      expect(
        screen.queryByText("Enter the endpoint URL, e.g. https://api.example.com/v1"),
      ).toBeNull();
      fireEvent.blur(screen.getByLabelText("Base URL"));
      expect(
        screen.getByText("Enter the endpoint URL, e.g. https://api.example.com/v1"),
      ).toBeInTheDocument();
      fireEvent.click(save);
      expect(api.saveSettings).not.toHaveBeenCalled();
    });

    it("sends the typed endpoint with the provider and model", async () => {
      const { api } = fakeApi({
        load: vi.fn(async () => settings({ providers: compatProviders })),
      });
      renderPage(api);

      fireEvent.change(await screen.findByLabelText("Provider"), {
        target: { value: "openai-compatible" },
      });
      fireEvent.change(screen.getByLabelText("Model"), { target: { value: "llama-3.3" } });
      fireEvent.change(screen.getByLabelText("Base URL"), {
        target: { value: "  https://llm.example.com/v1  " },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save provider and model" }));

      await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
      expect(api.saveSettings).toHaveBeenCalledWith({
        provider: "openai-compatible",
        model: "llama-3.3",
        base_url: "https://llm.example.com/v1",
      });
    });

    it("shows a real example when the endpoint is empty", async () => {
      const { api } = fakeApi({
        load: vi.fn(async () => settings({ providers: compatProviders })),
      });
      renderPage(api);

      fireEvent.change(await screen.findByLabelText("Provider"), {
        target: { value: "openai-compatible" },
      });

      const field = screen.getByLabelText("Base URL");
      expect(field).toHaveValue("");
      expect(field).toHaveAttribute("placeholder", "https://api.example.com/v1");
    });

    it("shows the catalog default as the placeholder when nothing is inherited", async () => {
      const { api } = fakeApi();
      renderPage(api);

      const field = await screen.findByLabelText("Base URL");
      expect(field).toHaveAttribute("placeholder", "https://api.openai.com/v1");
      expect(
        screen.getByText("Optional. Leave empty to use https://api.openai.com/v1."),
      ).toBeVisible();
    });

    it("renders the override the route writes, and clears it with null", async () => {
      const override = "https://proxy.example.com/v1";
      const { api } = fakeApi({
        load: vi.fn(async () =>
          settings({
            base_url: override,
            base_url_override: override,
            base_url_source: "workspace",
          }),
        ),
      });
      renderPage(api);

      const field = await screen.findByLabelText("Base URL");
      expect(field).toHaveValue(override);
      fireEvent.change(field, { target: { value: "" } });
      expect(
        screen.getByText("Saving with this field empty removes the override."),
      ).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Save provider and model" }));

      await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
      expect(api.saveSettings).toHaveBeenCalledWith({
        provider: "openai",
        model: "gpt-4.1-mini",
        base_url: null,
      });
    });

    it("keeps the saved pair and endpoint on screen after a save", async () => {
      const { api } = fakeApi({
        load: vi.fn(async () =>
          settings({
            provider: "openai",
            model: "gpt-4.1-mini",
            base_url: "https://user.example/v1",
            base_url_override: "https://user.example/v1",
            base_url_source: "user",
          }),
        ),
      });
      renderPage(api);

      fireEvent.change(await screen.findByLabelText("Model"), { target: { value: "gpt-5" } });
      fireEvent.change(screen.getByLabelText("Base URL"), {
        target: { value: "https://new.example/v1" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save provider and model" }));

      await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
      // The route writes the row that wins, so the response (not the old value) is what stays.
      expect(screen.getByLabelText("Model")).toHaveValue("gpt-5");
      expect(screen.getByLabelText("Base URL")).toHaveValue("https://new.example/v1");
      expect(screen.getByText("Provider and model saved.")).toBeVisible();
    });

    it("renders the pair the server saved, not the values the form held", async () => {
      const { api } = fakeApi({
        load: vi.fn(async () => settings()),
        saveSettings: vi.fn(async () =>
          settings({
            provider: "openai",
            model: "gpt-5-2026-01-01",
            base_url: "https://canonical.example/v1",
            base_url_override: "https://canonical.example/v1",
            base_url_source: "user",
          }),
        ),
      });
      renderPage(api);

      fireEvent.change(await screen.findByLabelText("Model"), {
        target: { value: "gpt-5 " },
      });
      fireEvent.change(screen.getByLabelText("Base URL"), {
        target: { value: "https://canonical.example/v1/" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save provider and model" }));

      await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
      // A server that normalises the model (or a proxy that stores it differently) must win.
      expect(screen.getByLabelText("Model")).toHaveValue("gpt-5-2026-01-01");
      expect(screen.getByLabelText("Base URL")).toHaveValue("https://canonical.example/v1");
    });

    it("accepts an inherited endpoint for an OpenAI-compatible provider", async () => {
      const { api } = fakeApi({
        load: vi.fn(async () =>
          settings({
            providers: compatProviders,
            provider: "openai-compatible",
            model: "llama-3.3",
            base_url: "https://workspace.example/v1",
            base_url_override: null,
            base_url_source: "workspace",
          }),
        ),
      });
      renderPage(api);

      const field = await screen.findByLabelText("Base URL");
      expect(field).toHaveValue("");
      expect(field).toHaveAttribute("placeholder", "https://workspace.example/v1");

      fireEvent.change(screen.getByLabelText("Model"), {
        target: { value: "llama-3.3:70b" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save provider and model" }));

      await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
      const body = (api.saveSettings as unknown as { mock: { calls: unknown[][] } }).mock
        .calls[0][0] as Record<string, unknown>;
      expect(body).not.toHaveProperty("base_url");
    });

    it("says in plain words why the server refused the endpoint, next to the field", async () => {
      const { api } = fakeApi({
        load: vi.fn(async () => settings({ providers: compatProviders })),
        saveSettings: vi.fn(async () => {
          throw new PlatformApiError(422, {
            code: "validation_error",
            message: "This base URL is not allowed",
            details: { fields: { base_url: "invalid" }, reason: "private_address" },
            request_id: "r2",
          });
        }),
      });
      renderPage(api);

      fireEvent.change(await screen.findByLabelText("Provider"), {
        target: { value: "openai-compatible" },
      });
      fireEvent.change(screen.getByLabelText("Model"), { target: { value: "llama-3.3" } });
      fireEvent.change(screen.getByLabelText("Base URL"), {
        target: { value: "https://10.0.0.5/v1" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save provider and model" }));

      expect(
        await screen.findByText(/private or local, so the server will not call it/),
      ).toBeInTheDocument();
      // The generic validation banner is not shown on top of the field message.
      expect(screen.queryByText("This base URL is not allowed")).toBeNull();
    });

    it("blocks the key save when the provider needs an endpoint and none is set", async () => {
      const { api } = fakeApi({
        load: vi.fn(async () =>
          settings({
            providers: compatProviders,
            provider: "openai-compatible",
            model: "llama-3.3",
            base_url: null,
            base_url_source: "none",
          }),
        ),
      });
      renderPage(api);

      fireEvent.change(await screen.findByLabelText(/Paste your/), {
        target: { value: "sk-test-1234567890abcdef" },
      });

      expect(screen.getByText("Enter the Base URL above before saving a key.")).toBeVisible();
      expect(screen.getByRole("button", { name: "Save key" })).toBeDisabled();
      expect(api.saveKey).not.toHaveBeenCalled();
    });

    it("keeps the typed key when only the endpoint was refused", async () => {
      const { api } = fakeApi({
        saveKey: vi.fn(async () => {
          throw new PlatformApiError(422, {
            code: "validation_error",
            message: "This base URL is not allowed",
            details: { fields: { base_url: "invalid" }, reason: "https_only" },
            request_id: "r3",
          });
        }),
      });
      renderPage(api);

      const key = await screen.findByLabelText(/Paste your OpenAI key/);
      fireEvent.change(key, { target: { value: "sk-test-1234567890abcdef" } });
      fireEvent.change(screen.getByLabelText("Base URL"), {
        target: { value: "http://llm.example.com/v1" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save key" }));

      expect(await screen.findByText("The Base URL must start with https://.")).toBeInTheDocument();
      expect(key).toHaveValue("sk-test-1234567890abcdef");
    });

    it("sends an unsaved endpoint with the key, and nothing when only an inherited one is on screen", async () => {
      const first = fakeApi();
      const view = renderPage(first.api);
      fireEvent.change(await screen.findByLabelText("Base URL"), {
        target: { value: "https://proxy.example.com/v1" },
      });
      fireEvent.change(screen.getByLabelText(/Paste your OpenAI key/), {
        target: { value: "sk-test-1234567890abcdef" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save key" }));
      await waitFor(() => expect(first.api.saveKey).toHaveBeenCalledTimes(1));
      expect(first.api.saveKey).toHaveBeenCalledWith(
        expect.objectContaining({ base_url: "https://proxy.example.com/v1" }),
      );
      view.unmount();

      const second = fakeApi({
        load: vi.fn(async () => settings({ base_url: "http://localhost:8001/v1" })),
      });
      renderPage(second.api);
      fireEvent.change(await screen.findByLabelText(/Paste your OpenAI key/), {
        target: { value: "sk-test-1234567890abcdef" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save key" }));
      await waitFor(() => expect(second.api.saveKey).toHaveBeenCalledTimes(1));
      const body = (second.api.saveKey as unknown as { mock: { calls: unknown[][] } }).mock
        .calls[0][0] as Record<string, unknown>;
      expect(body).not.toHaveProperty("base_url");
    });
  });

  describe("run limits", () => {
    it("shows each effective value, its source and the ceiling", async () => {
      const { api } = fakeApi();
      renderPage(api);

      expect(await screen.findByText("Run limits")).toBeVisible();
      expect(screen.getByLabelText("Output tokens per call (tokens)")).toBeInTheDocument();
      expect(
        screen.getByText("Now chat 5,000 (Default), build 16,000 (Default). Max 32,000."),
      ).toBeVisible();
      expect(screen.getByLabelText("Daily tasks (tasks)")).toBeInTheDocument();
      expect(screen.getByText("Now 20 (Default). Max 200.")).toBeVisible();
    });

    it("saves the changed limit and the daily cap, and nothing else", async () => {
      const { api } = fakeApi();
      renderPage(api);

      fireEvent.change(await screen.findByLabelText("Tool calls per run (calls)"), {
        target: { value: "25" },
      });
      fireEvent.change(screen.getByLabelText("Daily tasks (tasks)"), {
        target: { value: "50" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save limits" }));

      await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
      expect(api.saveSettings).toHaveBeenCalledWith({
        limits: { run: { user: { max_tool_calls: 25 } }, daily_tasks: { user: 50 } },
      });
    });

    it("clears an override with null when it is reset", async () => {
      const base = settings();
      const run = base.limits.run!;
      const { api } = fakeApi({
        load: vi.fn(async () =>
          settings({
            limits: { ...base.limits, run: { ...run, user: { max_tool_calls: 30 } } },
          }),
        ),
      });
      renderPage(api);

      const field = await screen.findByLabelText("Tool calls per run (calls)");
      expect(field).toHaveValue(30);
      fireEvent.click(screen.getByRole("button", { name: "Reset Tool calls per run" }));
      fireEvent.click(screen.getByRole("button", { name: "Save limits" }));

      await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
      expect(api.saveSettings).toHaveBeenCalledWith({
        limits: { run: { user: { max_tool_calls: null } } },
      });
    });

    it("refuses a value above the ceiling before any request", async () => {
      const { api } = fakeApi();
      renderPage(api);

      const field = await screen.findByLabelText("Tool calls per run (calls)");
      fireEvent.change(field, { target: { value: "999" } });

      expect(screen.getByText("Maximum is 100.")).toBeVisible();
      expect(screen.getByRole("button", { name: "Save limits" })).toBeDisabled();
      expect(api.saveSettings).not.toHaveBeenCalled();
    });

    it("says a billable limit applies only while the caller's key pays", async () => {
      const base = settings();
      const run = base.limits.run!;
      const { api } = fakeApi({
        load: vi.fn(async () =>
          settings({ limits: { ...base.limits, run: { ...run, user_applies: false } } }),
        ),
      });
      renderPage(api);

      expect(
        await screen.findByText(/apply only while your own key pays/),
      ).toBeVisible();
    });
  });

  it("names a workspace whose caps were never set", async () => {
    const { api } = fakeApi({
      load: vi.fn(async () =>
        settings({
          limits: {
            global: { daily_usd: 15, monthly_usd: 200, source: "env" },
            tenant: { daily_usd: null, monthly_usd: null, source: "unset" },
            user: { daily_usd: 1, daily_tokens: 100_000, source: "default" },
          },
        }),
      ),
    });
    renderPage(api);

    expect(await screen.findByText("Not set in this workspace")).toBeInTheDocument();
  });

  it("refuses a zero cap and says where the platform default comes from", async () => {
    const { api } = fakeApi();
    renderPage(api);

    const field = await screen.findByLabelText("Daily spend (USD)");
    fireEvent.change(field, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save caps" }));

    expect(
      await screen.findByText("Enter a number greater than zero, or leave it empty to inherit."),
    ).toBeInTheDocument();
    expect(api.saveSettings).not.toHaveBeenCalled();
  });

  it("does not blame the provider when the rate-limit store is down", async () => {
    const { api } = fakeApi({
      load: vi.fn(async () =>
        settings({
          configured: true,
          key_source: "user",
          key_last4: "9f3a",
          key_updated_at: "2026-11-23T10:00:00Z",
          agent_enabled: true,
        }),
      ),
      testConnection: vi.fn(async () => {
        throw new PlatformApiError(503, {
          code: "service_unavailable",
          message: "Rate limit store unavailable",
          details: {},
          request_id: "r4",
        });
      }),
    });
    renderPage(api);

    fireEvent.click(await screen.findByRole("button", { name: "Test connection" }));

    expect(
      await screen.findByText("The server could not run this request. Try again shortly."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/provider is not responding/i)).toBeNull();
  });

  it("turns a rate-limited connection test into a plain wait message", async () => {
    const { api } = fakeApi({
      load: vi.fn(async () =>
        settings({
          configured: true,
          key_source: "user",
          key_last4: "9f3a",
          key_updated_at: "2026-11-23T10:00:00Z",
          agent_enabled: true,
        }),
      ),
      testConnection: vi.fn(async () => {
        throw new PlatformApiError(429, {
          code: "rate_limited",
          message: "slow down",
          details: { retry_after_seconds: 45 },
          request_id: "r2",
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

  it("asks before removing a saved personal key", async () => {
    const { api } = fakeApi({
      load: vi.fn(async () =>
        settings({
          configured: true,
          key_source: "user",
          key_last4: "9f3a",
          key_updated_at: "2026-11-23T10:00:00Z",
        }),
      ),
    });
    renderPage(api);

    fireEvent.click(await screen.findByRole("button", { name: "Remove key" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove key" }));

    await waitFor(() => expect(api.removeKey).toHaveBeenCalledWith("user"));
  });

  it("shows a workspace key as managed, with an override path", async () => {
    const { api } = fakeApi({
      load: vi.fn(async () =>
        settings({
          configured: true,
          key_source: "workspace",
          key_last4: "b3f9",
          key_updated_at: "2026-11-23T10:00:00Z",
        }),
      ),
    });
    renderPage(api);

    expect(
      await screen.findByText(
        "A workspace key is answering right now. Saving your own replaces it for your turns.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Paste your OpenAI key/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove key" })).toBeNull();
  });

  it("names the unverified email instead of a permission problem", async () => {
    const load = vi.fn<AgentSettingsApi["load"]>().mockRejectedValueOnce(
      new PlatformApiError(403, {
        code: "email_not_verified",
        message: "Verify your email before continuing",
        details: {},
        request_id: "r4",
      }),
    );
    renderPage(fakeApi({ load }).api);

    expect(
      await screen.findByText(
        "Verify your email to use the agent. Check your inbox for the link.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("You do not have permission to change this setting."),
    ).toBeNull();
  });

  it("offers a retry when the page cannot load", async () => {
    const load = vi
      .fn<AgentSettingsApi["load"]>()
      .mockRejectedValueOnce(
        new PlatformApiError(503, {
          code: "service_unavailable",
          message: "boom",
          details: {},
          request_id: "r3",
        }),
      )
      .mockResolvedValueOnce(settings());
    renderPage(fakeApi({ load }).api);

    expect(await screen.findByText("Could not load the agent settings")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Provider")).toHaveValue("openai");
    expect(load).toHaveBeenCalledTimes(2);
  });
});
