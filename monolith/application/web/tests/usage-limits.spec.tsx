import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import UsageLimitsSettingsSection from "@/features/settings/sections/usage/UsageLimitsSettingsSection";
import { PlatformApiError } from "@/shared/api/platform";
import type {
  AgentRunLimits,
  AgentSettings,
  AgentSettingsApi,
  AgentSpendLimits,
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

function spend(overrides: Partial<AgentSpendLimits> = {}): AgentSpendLimits {
  return {
    self: { daily_usd: 2, monthly_usd: null, source: "self" },
    workspace: { daily_usd: 5, monthly_usd: 50, source: "workspace" },
    member_default: { daily_usd: null, monthly_usd: 20, source: "workspace" },
    ceiling: { daily_usd: 15, monthly_usd: 200, source: "operator" },
    members: [
      {
        user_id: "u1",
        name: "Ada Lovelace",
        override: { daily_usd: 3, monthly_usd: null },
        effective: { daily_usd: 3, monthly_usd: 20 },
      },
      {
        user_id: "u2",
        name: "Grace Hopper",
        override: null,
        effective: { daily_usd: 5, monthly_usd: 20 },
      },
    ],
    effective: { daily_usd: 2, monthly_usd: 20, source: "self" },
    enforced: true,
    ...overrides,
  };
}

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
      spend: spend(),
    },
    allow_platform_key: true,
    agent_enabled: true,
    permissions: {
      can_edit_settings: false,
      can_write_workspace_key: false,
      can_edit_own_caps: true,
      can_edit_workspace_caps: false,
      can_edit_member_caps: false,
    },
    model_limits: null,
    ...overrides,
  };
}

function fakeApi(overrides: Partial<AgentSettingsApi> = {}) {
  const api: AgentSettingsApi = {
    load: vi.fn(async () => settings()),
    saveSettings: vi.fn(async () => settings()),
    saveLimits: vi.fn(async () => settings()),
    loadBackends: vi.fn(async () => []),
    loadBackendPrefs: vi.fn(async () => ({
      prefs: {},
      provider_prefs: { enabled: true, display_name: null },
    })),
    saveBackendPrefs: vi.fn(async () => ({
      prefs: { enabled: true, display_name: null },
      tutor_backend: null,
    })),
    loadProviders: vi.fn(async () => []),
    createProvider: vi.fn(async () => {
      throw new Error("unexpected createProvider");
    }),
    updateProvider: vi.fn(async () => {
      throw new Error("unexpected updateProvider");
    }),
    deleteProvider: vi.fn(async () => {
      throw new Error("unexpected deleteProvider");
    }),
    saveProviderModels: vi.fn(async () => {
      throw new Error("unexpected saveProviderModels");
    }),
    saveProviderKey: vi.fn(async () => {
      throw new Error("unexpected saveProviderKey");
    }),
    saveKey: vi.fn(async () => ({
      scope: "user" as const,
      provider: "openai",
      last4: null,
      updated_at: null,
    })),
    removeKey: vi.fn(async () => undefined),
    testConnection: vi.fn(async () => ({ ok: true })),
    loadUsage: vi.fn(async () => ({
      timezone: "UTC",
      today: { usd: 0, tokens: 0, turns: 0 },
      month: { usd: 0, tokens: 0, turns: 0 },
      caps: {},
      by_billing: { platform: 0, byok: 0 },
    })),
    ...overrides,
  };
  return api;
}

/** Owner/admin permissions: workspace and member layers become editable. */
function ownerApi(overrides: Partial<AgentSettings> = {}) {
  return fakeApi({
    load: vi.fn(async () =>
      settings({
        permissions: {
          can_edit_settings: true,
          can_write_workspace_key: true,
          can_edit_own_caps: true,
          can_edit_workspace_caps: true,
          can_edit_member_caps: true,
        },
        ...overrides,
      }),
    ),
  });
}

function memberApi(overrides: Partial<AgentSettings> = {}) {
  return fakeApi({
    load: vi.fn(async () =>
      settings({
        permissions: {
          can_edit_settings: false,
          can_write_workspace_key: false,
          can_edit_own_caps: true,
          can_edit_workspace_caps: false,
          can_edit_member_caps: false,
        },
        ...overrides,
      }),
    ),
  });
}

/** The twelve #81 remainder fields, at their #81 defaults and rails. */
function runLimits(overrides: Partial<AgentRunLimits> = {}): AgentRunLimits {
  const chat = {
    max_cost_usd: 0.1,
    task_timeout_seconds: 40,
    completion_max_tokens: 8192,
    completion_timeout_seconds: 120,
    max_input_chars: 24000,
    prompt_max_chars: 4000,
    context_max_total_chars: 24000,
    home_context_max_chars: 11000,
    history_max_messages: 12,
    history_max_message_chars: 4000,
    max_quiz_blocks: 10,
    max_remembered: 3,
  };
  const build = {
    ...chat,
    max_cost_usd: 1,
    prompt_max_chars: 16000,
  };
  const sources = {
    ...Object.fromEntries(Object.keys(chat).map((name) => [name, "default"])),
    // The caller's own override above is what binds for this non-billable field.
    history_max_messages: "user",
  };
  return {
    resolved: {
      chat: { values: chat, sources },
      build: { values: build, sources },
    },
    kinds: { chat: ["home_chat"], build: ["builder_chat"] },
    ceilings: {
      max_cost_usd: 10,
      task_timeout_seconds: 600,
      completion_max_tokens: 32000,
      completion_timeout_seconds: 600,
      max_input_chars: 400000,
      prompt_max_chars: 32000,
      context_max_total_chars: 400000,
      home_context_max_chars: 200000,
      history_max_messages: 50,
      history_max_message_chars: 32000,
      max_quiz_blocks: 50,
      max_remembered: 20,
    },
    tenant: {},
    user: { history_max_messages: 12 },
    user_applies: true,
    daily_tasks: { value: 20, source: "default", ceiling: 200, tenant: null, user: null },
    ...overrides,
  };
}

function memberRunApi(run: AgentRunLimits) {
  return memberApi({ limits: { spend: spend(), run } });
}

function runSection() {
  return screen.getByRole("heading", { name: "Run limits" }).closest("section")!;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("usage & limits page", () => {
  it("shows the member only their own layer, with its source", async () => {
    render(<UsageLimitsSettingsSection api={memberApi()} />);

    expect(await screen.findByRole("heading", { name: "My limits" })).toBeVisible();
    // The workspace explainer sits under the page title for everyone.
    expect(screen.getByText(/Your workspace holds your courses, paths, learners/)).toBeVisible();
    // Role matrix: a member without the cap permissions sees nothing else.
    expect(screen.queryByText("Workspace limits")).toBeNull();
    expect(screen.queryByText("Member limits")).toBeNull();
    // Source labels: every field answers where its number comes from.
    expect(screen.getByLabelText("Daily spend (USD)")).toHaveValue("2");
    expect(screen.getByText("Set here")).toBeInTheDocument();
  });

  it("shows the owner all three layers, including the operator ceiling", async () => {
    render(<UsageLimitsSettingsSection api={ownerApi()} />);

    expect(await screen.findByRole("heading", { name: "Workspace limits" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Member limits" })).toBeVisible();
    expect(screen.getByText("Operator ceiling (read-only)")).toBeVisible();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("Grace Hopper")).toBeInTheDocument();
  });

  it("labels a field that inherits the layer above, not the value set here", async () => {
    render(<UsageLimitsSettingsSection api={memberApi()} />);

    await screen.findByLabelText("Monthly spend (USD)");
    expect(screen.getByLabelText("Monthly spend (USD)")).toHaveValue("");
    expect(screen.getByText("Inherited from workspace")).toBeInTheDocument();
  });

  it("saves the self scope with only the changed field", async () => {
    const api = memberApi();
    render(<UsageLimitsSettingsSection api={api} />);

    const field = await screen.findByLabelText("Daily spend (USD)");
    fireEvent.change(field, { target: { value: "4.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save limits" }));

    await waitFor(() => expect(api.saveLimits).toHaveBeenCalledTimes(1));
    expect(api.saveLimits).toHaveBeenCalledWith({ scope: "self", daily_usd: 4.5 });
  });

  it("sends null to inherit, refusing zero before any request", async () => {
    const api = memberApi();
    render(<UsageLimitsSettingsSection api={api} />);

    const field = await screen.findByLabelText("Daily spend (USD)");
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save limits" }));
    await waitFor(() =>
      expect(api.saveLimits).toHaveBeenCalledWith({ scope: "self", daily_usd: null }),
    );

    fireEvent.change(field, { target: { value: "0" } });
    expect(
      screen.getByText("Enter a number greater than zero, or leave it empty to inherit."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Save limits" })).toBeDisabled();
    expect(api.saveLimits).toHaveBeenCalledTimes(1);
  });

  it("refuses a value above the operator ceiling", async () => {
    const api = memberApi();
    render(<UsageLimitsSettingsSection api={api} />);

    const field = await screen.findByLabelText("Daily spend (USD)");
    fireEvent.change(field, { target: { value: "999" } });

    expect(screen.getByText("Maximum is 15.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Save limits" })).toBeDisabled();
    expect(api.saveLimits).not.toHaveBeenCalled();
  });

  it("saves a workspace cap under the workspace scope", async () => {
    const api = ownerApi();
    render(<UsageLimitsSettingsSection api={api} />);

    await screen.findByRole("heading", { name: "Workspace limits" });
    const workspace = screen.getByRole("heading", { name: "Workspace limits" }).closest(
      "section",
    )!;
    const field = within(workspace).getByLabelText("Daily spend (USD)");
    fireEvent.change(field, { target: { value: "7.5" } });
    fireEvent.click(within(workspace).getByRole("button", { name: "Save limits" }));

    await waitFor(() => expect(api.saveLimits).toHaveBeenCalledTimes(1));
    expect(api.saveLimits).toHaveBeenCalledWith({ scope: "workspace", daily_usd: 7.5 });
  });

  it("says which members inherit the workspace and saves a per-member override", async () => {
    const api = ownerApi();
    render(<UsageLimitsSettingsSection api={api} />);

    await screen.findByText("Ada Lovelace");
    // A member without an override says so in words, not with a number.
    const ada = screen.getByText("Ada Lovelace").closest("div")!.parentElement!;
    expect(within(ada).getByText("Set here")).toBeInTheDocument();
    const grace = screen.getByText("Grace Hopper").closest("div")!.parentElement!;
    expect(within(grace).getAllByText("Inherits workspace").length).toBeGreaterThan(0);

    const field = within(grace).getByLabelText("Daily spend (USD)");
    fireEvent.change(field, { target: { value: "1.25" } });
    const graceForm = field.closest("form")!;
    fireEvent.click(within(graceForm).getByRole("button", { name: "Save limits" }));

    await waitFor(() => expect(api.saveLimits).toHaveBeenCalledTimes(1));
    expect(api.saveLimits).toHaveBeenCalledWith({
      scope: "member",
      user_id: "u2",
      daily_usd: 1.25,
    });
  });

  it("saves the member default under the member scope without a user id", async () => {
    const api = ownerApi();
    render(<UsageLimitsSettingsSection api={api} />);

    await screen.findByRole("heading", { name: "Member limits" });
    const memberSection = screen.getByRole("heading", { name: "Member limits" }).closest(
      "section",
    )!;
    const defaults = within(memberSection)
      .getByText("Default for members")
      .closest("div")!;
    const field = within(defaults).getByLabelText("Monthly spend (USD)");
    fireEvent.change(field, { target: { value: "30" } });
    fireEvent.click(within(defaults).getByRole("button", { name: "Save limits" }));

    await waitFor(() => expect(api.saveLimits).toHaveBeenCalledTimes(1));
    expect(api.saveLimits).toHaveBeenCalledWith({ scope: "member", monthly_usd: 30 });
  });

  it("moves daily tasks onto this page and saves them with the self scope", async () => {
    const api = memberApi({
      limits: {
        global: { daily_usd: 15, monthly_usd: 200, source: "env" },
        tenant: { daily_usd: 5, monthly_usd: null, source: "tenant" },
        user: { daily_usd: 1, daily_tokens: 100_000, source: "default" },
        spend: spend(),
        run: {
          resolved: { chat: { values: {}, sources: {} }, build: { values: {}, sources: {} } },
          kinds: { chat: [], build: [] },
          ceilings: {},
          tenant: {},
          user: {},
          user_applies: true,
          daily_tasks: { value: 20, source: "default", ceiling: 200, tenant: null, user: null },
        },
      },
    });
    render(<UsageLimitsSettingsSection api={api} />);

    const field = await screen.findByLabelText("Daily tasks (tasks)");
    expect(field).toHaveValue("");
    fireEvent.change(field, { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "Save limits" }));

    await waitFor(() => expect(api.saveLimits).toHaveBeenCalledTimes(1));
    expect(api.saveLimits).toHaveBeenCalledWith({ scope: "self", daily_tasks: 50 });
  });

  it("says the caps are not enforced while the backend has not landed", async () => {
    render(
      <UsageLimitsSettingsSection
        api={memberApi({ limits: { spend: spend({ enforced: false }) } })}
      />,
    );

    expect(
      await screen.findByText(
        "Saved caps are stored but not applied to turns yet; the operator ceiling is what binds today.",
      ),
    ).toBeVisible();
  });

  it("keeps quiet about enforcement once the server enforces the caps", async () => {
    render(<UsageLimitsSettingsSection api={memberApi()} />);

    await screen.findByRole("heading", { name: "My limits" });
    expect(
      screen.queryByText(/not applied to turns yet/),
    ).toBeNull();
  });

  it("states that the service is missing instead of rendering an empty form", async () => {
    const api = fakeApi({
      load: vi.fn(async () =>
        settings({ limits: { tenant: { daily_usd: 5, source: "tenant" } } }),
      ),
    });
    render(<UsageLimitsSettingsSection api={api} />);

    expect(
      await screen.findByText("Usage limits are not available on this server yet."),
    ).toBeVisible();
    expect(screen.queryByLabelText("Daily spend (USD)")).toBeNull();
    expect(api.saveLimits).not.toHaveBeenCalled();
  });

  it("offers a retry when the page cannot load", async () => {
    const api = fakeApi({
      load: vi.fn(async () => {
        throw new Error("network down");
      }),
    });
    render(<UsageLimitsSettingsSection api={api} />);

    expect(await screen.findByText("network down")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("shows all twelve remaining run-limit fields for the caller, with Now and Max", async () => {
    render(<UsageLimitsSettingsSection api={memberRunApi(runLimits())} />);

    await screen.findByRole("heading", { name: "Run limits" });
    const section = runSection();
    for (const label of [
      "Maximum cost per run (USD)",
      "Task timeout (seconds)",
      "Completion tokens (tokens)",
      "Completion timeout (seconds)",
      "Request input length (characters)",
      "Prompt length (characters)",
      "Total context length (characters)",
      "Home context length (characters)",
      "History messages kept (messages)",
      "History message length (characters)",
      "Quiz blocks per reply (blocks)",
      "Facts remembered per reply (facts)",
    ]) {
      expect(within(section).getByLabelText(label)).toBeInTheDocument();
    }
    // The caller's own override is the draft; the hint states the effective
    // value, its source and the rail (chat and build agree here).
    expect(within(section).getByLabelText("History messages kept (messages)")).toHaveValue("12");
    expect(within(section).getByText("Now 12 (Yours). Max 50.")).toBeVisible();
    // A member sees no tenant editor, and the #89 fields are not duplicated here.
    expect(screen.queryByRole("heading", { name: "Workspace run limits" })).toBeNull();
    expect(within(section).queryByLabelText("Output tokens per call (tokens)")).toBeNull();
    // The caller's own key pays, so the billable caveat stays quiet.
    expect(within(section).queryByText(/Billable limits you set here/)).toBeNull();
  });

  it("omits a run-limit field the payload does not carry instead of inventing it", async () => {
    const run = runLimits();
    delete run.ceilings.max_remembered;
    render(<UsageLimitsSettingsSection api={memberRunApi(run)} />);

    await screen.findByRole("heading", { name: "Run limits" });
    expect(within(runSection()).queryByLabelText("Facts remembered per reply (facts)")).toBeNull();
    expect(within(runSection()).getByLabelText("Quiz blocks per reply (blocks)")).toBeInTheDocument();
  });

  it("saves the caller's run limits with only the changed fields, decimals included", async () => {
    const api = memberRunApi(runLimits());
    render(<UsageLimitsSettingsSection api={api} />);

    await screen.findByRole("heading", { name: "Run limits" });
    const section = runSection();
    fireEvent.change(within(section).getByLabelText("Maximum cost per run (USD)"), {
      target: { value: "0.5" },
    });
    fireEvent.change(within(section).getByLabelText("History messages kept (messages)"), {
      target: { value: "15" },
    });
    fireEvent.click(within(section).getByRole("button", { name: "Save limits" }));

    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
    expect(api.saveSettings).toHaveBeenCalledWith({
      limits: { run: { user: { max_cost_usd: 0.5, history_max_messages: 15 } } },
    });
  });

  it("resets a field to inherit by saving null", async () => {
    const api = memberRunApi(runLimits());
    render(<UsageLimitsSettingsSection api={api} />);

    await screen.findByRole("heading", { name: "Run limits" });
    const section = runSection();
    fireEvent.click(within(section).getByRole("button", { name: "Reset History messages kept" }));
    expect(within(section).getByLabelText("History messages kept (messages)")).toHaveValue("");
    fireEvent.click(within(section).getByRole("button", { name: "Save limits" }));

    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
    expect(api.saveSettings).toHaveBeenCalledWith({
      limits: { run: { user: { history_max_messages: null } } },
    });
  });

  it("refuses a value above the rail and a fractional or zero value before any request", async () => {
    const api = memberRunApi(runLimits());
    render(<UsageLimitsSettingsSection api={api} />);

    await screen.findByRole("heading", { name: "Run limits" });
    const section = runSection();
    fireEvent.change(within(section).getByLabelText("Facts remembered per reply (facts)"), {
      target: { value: "21" },
    });
    fireEvent.change(within(section).getByLabelText("Task timeout (seconds)"), {
      target: { value: "1.5" },
    });
    fireEvent.change(within(section).getByLabelText("Maximum cost per run (USD)"), {
      target: { value: "0" },
    });

    expect(within(section).getByText("Maximum is 20.")).toBeVisible();
    expect(within(section).getByText("Enter a whole number greater than zero.")).toBeVisible();
    expect(
      within(section).getByText("Enter a number greater than zero, or leave it empty to inherit."),
    ).toBeVisible();
    expect(within(section).getByRole("button", { name: "Save limits" })).toBeDisabled();
    expect(api.saveSettings).not.toHaveBeenCalled();
  });

  it("warns that a personal billable value applies only while the caller's own key pays", async () => {
    render(<UsageLimitsSettingsSection api={memberRunApi(runLimits({ user_applies: false }))} />);

    await screen.findByRole("heading", { name: "Run limits" });
    expect(
      within(runSection()).getByText(
        "Billable limits you set here apply only while your own key pays. Platform-key runs keep the workspace or default number.",
      ),
    ).toBeVisible();
  });

  it("maps a server field error back to the run-limit field", async () => {
    const api = memberRunApi(runLimits());
    (api.saveSettings as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new PlatformApiError(422, {
        code: "validation_error",
        message: "Agent limits must stay inside the safety rails",
        details: { fields: { "limits.run.user.max_cost_usd": "above_ceiling" } },
        request_id: "r-run",
      }),
    );
    render(<UsageLimitsSettingsSection api={api} />);

    await screen.findByRole("heading", { name: "Run limits" });
    const section = runSection();
    fireEvent.change(within(section).getByLabelText("Maximum cost per run (USD)"), {
      target: { value: "5" },
    });
    fireEvent.click(within(section).getByRole("button", { name: "Save limits" }));

    expect(
      await within(section).findByText("Some limits were refused. Check the fields marked below."),
    ).toBeVisible();
    expect(within(section).getByText(/Maximum is/)).toBeVisible();
  });

  it("saves the tenant run limits only in the admin-gated workspace editor", async () => {
    const api = ownerApi({ limits: { spend: spend(), run: runLimits() } });
    render(<UsageLimitsSettingsSection api={api} />);

    await screen.findByRole("heading", { name: "Workspace run limits" });
    const workspaceBlock = screen
      .getByRole("heading", { name: "Workspace run limits" })
      .closest("div")!;
    fireEvent.change(within(workspaceBlock).getByLabelText("Prompt length (characters)"), {
      target: { value: "9000" },
    });
    fireEvent.click(within(workspaceBlock).getByRole("button", { name: "Save limits" }));

    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
    expect(api.saveSettings).toHaveBeenCalledWith({
      limits: { run: { tenant: { prompt_max_chars: 9000 } } },
    });
  });
});
