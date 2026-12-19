import React from "react";
import { act } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { AgentModesSection } from "@/features/settings/sections/agent/modes/AgentModesSection";
import { PlatformApiError } from "@/shared/api/platform";
import type { AgentSettingsApi, ProviderProfile } from "@/lib/agent-settings";
import type {
  AgentBinding,
  AgentCard,
  AgentModeCard,
  AgentModesApi,
  AgentModePatch,
} from "@/lib/agent-modes";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) =>
            String(values[name] ?? ""),
          )
        : key,
  }),
}));

const PROFILE_ID = "11111111-1111-4111-8111-111111111111";
const PROFILE_ID_2 = "22222222-2222-4222-8222-222222222222";

const profiles = [
  {
    id: PROFILE_ID,
    name: "Work gateway",
    base_url: "https://api.example.test/v1",
    enabled: true,
    has_key: true,
    key_last4: "1234",
    key_updated_at: null,
    models: [
      {
        model_id: "gpt-4.1-mini",
        display_name: "GPT 4.1 mini",
        context_window: null,
        max_output_tokens: null,
        multimodal: false,
        favourite: false,
        hidden: false,
        reasoning_effort: null,
        extra_params: {},
      },
      {
        model_id: "gpt-4.1",
        display_name: null,
        context_window: null,
        max_output_tokens: null,
        multimodal: false,
        favourite: false,
        hidden: false,
        reasoning_effort: null,
        extra_params: {},
      },
    ],
  },
  {
    id: PROFILE_ID_2,
    name: "Turned off profile",
    base_url: null,
    enabled: false,
    has_key: true,
    key_last4: "9999",
    key_updated_at: null,
    models: [],
  },
] as unknown as ProviderProfile[];

function modeCard(overrides: Partial<AgentModeCard> & { mode: string }): AgentModeCard {
  const label = overrides.mode.charAt(0).toUpperCase() + overrides.mode.slice(1);
  return {
    ...overrides,
    mode: overrides.mode,
    label,
    guideline: overrides.guideline ?? "",
    config: overrides.config ?? { allow_subagents: true, max_delegations: 4 },
    binding: overrides.binding ?? null,
    effective: overrides.effective ?? {
      provider_id: PROFILE_ID,
      model: "gpt-4.1-mini",
      params: {},
      source: "default",
    },
    fixed: overrides.fixed ?? { tools: ["skill.read"] },
  };
}

function modesPage(): AgentModeCard[] {
  return [
    modeCard({
      mode: "chat",
      guideline: "Keep answers short.",
      binding: { provider_id: PROFILE_ID, model: "gpt-4.1-mini", params: {} },
      effective: { provider_id: PROFILE_ID, model: "gpt-4.1-mini", params: {}, source: "mode" },
    }),
    // Build names no model of its own: it follows the default binding.
    modeCard({ mode: "build", config: { allow_subagents: false, max_delegations: 2 } }),
    // Teach does not resolve at all; the reason is the resolver's own word.
    modeCard({
      mode: "teach",
      effective: {
        provider_id: null,
        model: null,
        params: {},
        source: "default",
        reason: "key_missing",
      },
    }),
  ];
}

const defaultBinding: AgentBinding = { provider_id: PROFILE_ID, model: "gpt-4.1", params: {} };

const agentCards: AgentCard[] = [
  {
    key: "sub:researcher",
    name: "researcher",
    description: "Finds sources for a lesson.",
    builtin: true,
    fixed: true,
    enabled: true,
    available: true,
    source_sha: "abc",
    source_text: "---\nname: researcher\n---\nFind sources.",
    binding: null,
    effective: { model: "gpt-4.1-mini", source: "main:chat" },
    tools: ["web.search"],
    skills: ["research"],
    modes: ["build"],
  },
  {
    key: "sub:lesson-critic",
    name: "lesson-critic",
    description: "Reads a lesson and says what to fix.",
    builtin: true,
    fixed: true,
    enabled: true,
    available: true,
    source_sha: "def",
    source_text: "---\nname: lesson-critic\n---\nCritique the lesson.",
    binding: null,
    effective: { model: "gpt-4.1-mini", source: "main:chat" },
    tools: [],
    skills: [],
    modes: ["teach"],
  },
  {
    key: "sub:my-helper",
    name: "my-helper",
    description: "My own agent.",
    builtin: false,
    fixed: false,
    enabled: true,
    available: true,
    source_sha: "ghi",
    source_text: "---\nname: my-helper\n---\nHelp me plan a unit.",
    binding: { provider_id: PROFILE_ID, model: "gpt-4.1-mini", params: {} },
    effective: { model: "gpt-4.1-mini", source: "agent" },
    tools: [],
    skills: ["planning"],
    modes: [],
  },
];

type Calls = {
  patchMode: [string, AgentModePatch][];
  clearModeBinding: string[];
  saveDefault: { provider_id: string; model: string }[];
  setAgentEnabled: [string, boolean][];
  setAgentModel: [string, { provider_id: string; model: string }][];
  clearAgentModel: string[];
};

function fakeApi(overrides: { modes?: () => Promise<AgentModeCard[]> } = {}) {
  const calls: Calls = {
    patchMode: [],
    clearModeBinding: [],
    saveDefault: [],
    setAgentEnabled: [],
    setAgentModel: [],
    clearAgentModel: [],
  };
  const api: AgentModesApi = {
    loadModes: overrides.modes ?? (async () => modesPage()),
    loadDefault: async () => defaultBinding,
    loadAgents: async () => agentCards,
    patchMode: async (mode, input) => {
      calls.patchMode.push([mode, input]);
      return modesPage().find((card) => card.mode === mode)!;
    },
    clearModeBinding: async (mode) => {
      calls.clearModeBinding.push(mode);
    },
    saveDefault: async (input) => {
      calls.saveDefault.push({ provider_id: input.provider_id, model: input.model });
      return { provider_id: input.provider_id, model: input.model, params: {} };
    },
    setAgentEnabled: async (slug, enabled) => {
      calls.setAgentEnabled.push([slug, enabled]);
      return { ...agentCards[2], enabled };
    },
    setAgentModel: async (slug, input) => {
      calls.setAgentModel.push([slug, { provider_id: input.provider_id, model: input.model }]);
      return { ...input, key: `sub:${slug}`, params: {} };
    },
    clearAgentModel: async (slug) => {
      calls.clearAgentModel.push(slug);
    },
  };
  const providers: AgentSettingsApi = {
    loadProviders: async () => profiles,
  } as unknown as AgentSettingsApi;
  return { api, providers, calls };
}

function renderSection(options: { api?: AgentModesApi; providers?: AgentSettingsApi } = {}) {
  const fake = options.api ? null : fakeApi();
  const api = options.api ?? fake!.api;
  const providers = options.providers ?? fake?.providers;
  const view = render(<AgentModesSection api={api} providersApi={providers} canEdit />);
  return { view, calls: fake?.calls };
}

function card(name: "Chat" | "Build" | "Teach"): HTMLElement {
  return screen.getByRole("region", { name });
}

beforeEach(() => {
  vi.restoreAllMocks();
});

it("renders the three mode cards in the server's order", async () => {
  renderSection();

  const chat = await screen.findByRole("region", { name: "Chat" });
  const build = screen.getByRole("region", { name: "Build" });
  const teach = screen.getByRole("region", { name: "Teach" });
  expect(chat).toBeTruthy();
  // Server order, not alphabetical and not sorted by the page.
  expect(chat.compareDocumentPosition(build) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(build.compareDocumentPosition(teach) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("names a mode's own model, one following the default, and one that does not resolve", async () => {
  renderSection();

  const chat = within(await screen.findByRole("region", { name: "Chat" }));
  expect(chat.getByText("This mode uses its own model.")).toBeTruthy();
  expect(chat.getByText("Running on gpt-4.1-mini.")).toBeTruthy();
  // The picker names the stored target.
  expect((chat.getByLabelText("Chat mode model") as HTMLSelectElement).value).toBe("gpt-4.1-mini");

  const build = within(screen.getByRole("region", { name: "Build" }));
  expect(build.getByText("This mode follows the default model.")).toBeTruthy();
  // No own binding: the pickers sit on the leading option.
  expect((build.getByLabelText("Build mode provider") as HTMLSelectElement).value).toBe("");

  const teach = within(screen.getByRole("region", { name: "Teach" }));
  // The reason appears once on the card line and once in the picker's
  // unavailable option: both are the resolver's own reason, never a code.
  expect(teach.getAllByText(/The provider saved for this setting has no key\./).length).toBe(2);
  expect(teach.getByText("No model resolves for this mode yet.", { exact: false })).toBeTruthy();
  // "mode" covers this mode's own binding; this one is about the default.
  expect(teach.queryByText("No default model is set yet.", { exact: false })).toBeNull();
});

it("counts guideline characters against the 1400 the server enforces", async () => {
  renderSection();
  const chat = within(await screen.findByRole("region", { name: "Chat" }));
  const area = chat.getByLabelText("Chat mode guideline") as HTMLTextAreaElement;

  expect(area.maxLength).toBe(1400);
  expect(chat.getByText("19 of 1400 characters")).toBeTruthy();

  fireEvent.change(area, { target: { value: "Be brief." } });
  expect(chat.getByText("9 of 1400 characters")).toBeTruthy();
});

it("bounds max delegations to 0-10 and saves the config keys it changed", async () => {
  const { calls } = renderSection();
  const chat = within(await screen.findByRole("region", { name: "Chat" }));
  const input = chat.getByLabelText("Chat mode max delegations") as HTMLInputElement;

  expect(input.min).toBe("0");
  expect(input.max).toBe("10");

  fireEvent.change(input, { target: { value: "42" } });
  expect(input.value).toBe("10");
  fireEvent.change(input, { target: { value: "-3" } });
  expect(input.value).toBe("0");

  fireEvent.change(input, { target: { value: "6" } });
  await act(async () => {
    fireEvent.click(chat.getByRole("button", { name: "Save" }));
  });

  // Only the changed key goes out; the switch and the binding are untouched.
  expect(calls!.patchMode).toEqual([
    ["chat", { config: { allow_subagents: true, max_delegations: 6 } }],
  ]);
});

it("turns sub-agents off from the card's switch and sends only that", async () => {
  const { calls } = renderSection();
  const chat = within(await screen.findByRole("region", { name: "Chat" }));
  const toggle = chat.getByRole("switch", { name: "Chat mode allows sub-agents" });

  expect(toggle.getAttribute("aria-checked")).toBe("true");
  await act(async () => {
    fireEvent.click(toggle);
  });
  expect(toggle.getAttribute("aria-checked")).toBe("false");

  await act(async () => {
    fireEvent.click(chat.getByRole("button", { name: "Save" }));
  });
  expect(calls!.patchMode).toEqual([
    ["chat", { config: { allow_subagents: false, max_delegations: 4 } }],
  ]);
});

it("saves a guideline on its own, then Reset discards it", async () => {
  const { calls } = renderSection();
  const chat = within(await screen.findByRole("region", { name: "Chat" }));
  const area = chat.getByLabelText("Chat mode guideline") as HTMLTextAreaElement;

  fireEvent.change(area, { target: { value: "Answer in one sentence." } });
  await act(async () => {
    fireEvent.click(chat.getByRole("button", { name: "Save" }));
  });
  expect(calls!.patchMode).toEqual([["chat", { guideline: "Answer in one sentence." }]]);

  // Reset returns the staged text to what the server sent.
  fireEvent.change(area, { target: { value: "something else" } });
  fireEvent.click(chat.getByRole("button", { name: "Reset" }));
  expect(area.value).toBe("Keep answers short.");
});

it("clears a mode's own model so it follows the default again", async () => {
  const { calls } = renderSection();
  const chat = within(await screen.findByRole("region", { name: "Chat" }));

  await act(async () => {
    fireEvent.click(chat.getByRole("button", { name: "Chat mode clear model" }));
  });

  expect(calls!.clearModeBinding).toEqual(["chat"]);
  expect(calls!.patchMode).toEqual([]);
});

it("saves the default binding, which the engine choice does not own", async () => {
  const { calls } = renderSection();
  const cardRegion = within(await screen.findByRole("region", { name: "Default model" }));

  expect(
    cardRegion.getByText(
      "The engine that answers a turn is chosen in the provider library below; this is only the model fallback.",
    ),
  ).toBeTruthy();

  fireEvent.change(cardRegion.getByLabelText("Default binding model"), {
    target: { value: "gpt-4.1-mini" },
  });
  await act(async () => {
    fireEvent.click(cardRegion.getByRole("button", { name: "Save" }));
  });

  expect(calls!.saveDefault).toEqual([{ provider_id: PROFILE_ID, model: "gpt-4.1-mini" }]);
});

it("lists built-in agents behind a disclosure and the caller's own agents up front", async () => {
  renderSection();

  const own = within(await screen.findByRole("region", { name: "my-helper" }));
  expect(own.getByRole("switch", { name: "Enable my-helper" })).toBeTruthy();
  // Built-ins are collapsed until asked for.
  expect(screen.queryByRole("region", { name: "researcher" })).toBeNull();
  const disclosure = screen.getByRole("button", { name: "Built-in agents" });
  expect(disclosure.getAttribute("aria-expanded")).toBe("false");

  fireEvent.click(disclosure);

  const builtins = screen.getByRole("list", { name: "" }) ?? null;
  expect(builtins).toBeTruthy();
  expect(screen.getByText("researcher")).toBeTruthy();
  expect(screen.getByText("lesson-critic")).toBeTruthy();
  // Read-only chips, no switches for a built-in.
  expect(screen.queryByRole("switch", { name: "Enable researcher" })).toBeNull();
  expect(screen.getByText("web.search")).toBeTruthy();
});

it("enables and disables an own agent with PATCH { enabled }", async () => {
  const { calls } = renderSection();
  const own = within(await screen.findByRole("region", { name: "my-helper" }));
  const toggle = own.getByRole("switch", { name: "Enable my-helper" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");

  await act(async () => {
    fireEvent.click(toggle);
  });

  expect(calls!.setAgentEnabled).toEqual([["my-helper", false]]);
  // The switch follows the server's answer, not a page-local guess.
  await waitFor(() =>
    expect(
      within(cardLike("my-helper"))
        .getByRole("switch", { name: "Enable my-helper" })
        .getAttribute("aria-checked"),
    ).toBe("false"),
  );
});

it("sets an agent's model with PUT and inherits again with DELETE", async () => {
  const { calls } = renderSection();
  const own = within(await screen.findByRole("region", { name: "my-helper" }));

  fireEvent.change(own.getByLabelText("my-helper model"), {
    target: { value: "gpt-4.1" },
  });
  await act(async () => {
    fireEvent.click(own.getByRole("button", { name: "Save my-helper model" }));
  });
  expect(calls!.setAgentModel).toEqual([
    ["my-helper", { provider_id: PROFILE_ID, model: "gpt-4.1" }],
  ]);

  // Picking the leading option asks for "inherit" and the save deletes the binding.
  fireEvent.change(own.getByLabelText("my-helper provider"), { target: { value: "" } });
  await act(async () => {
    fireEvent.click(own.getByRole("button", { name: "Save my-helper model" }));
  });
  expect(calls!.clearAgentModel).toEqual(["my-helper"]);
});

it("shows AGENT.md read-only from the list, with no editor and nothing to export", async () => {
  renderSection();
  const own = within(await screen.findByRole("region", { name: "my-helper" }));

  expect(screen.queryByText(/Help me plan a unit\./)).toBeNull();
  fireEvent.click(own.getByRole("button", { name: "View AGENT.md" }));

  const pre = await screen.findByText(/Help me plan a unit\./);
  expect(pre.tagName).toBe("PRE");
  // No way to edit or move the document from this page: no text field in the
  // agent's region at all, and no export/delete/create control anywhere. The
  // text is the list's own source_text; nothing is fetched to show it.
  expect(within(cardLike("my-helper")).queryByRole("textbox")).toBeNull();
  expect(
    screen.queryByRole("button", { name: /Export|Download|Delete agent|Create agent/i }),
  ).toBeNull();
});

it("draws one callout and no controls when both routes are off", async () => {
  const off = () =>
    Promise.reject(
      new PlatformApiError(404, {
        code: "not_found",
        message: "Not found",
        details: {},
        request_id: "",
      }),
    );
  const api = {
    ...fakeApi().api,
    loadModes: off,
    loadDefault: off,
    loadAgents: off,
  } as AgentModesApi;
  renderSection({ api });

  await screen.findByTestId("agent-modes-flag-off");
  expect(
    screen.getByText("Modes and sub-agents are not available on this deployment yet."),
  ).toBeTruthy();
  expect(
    screen.getByText(
      "An administrator has not turned them on. Your provider, model and key below keep working exactly as they do today.",
    ),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();

  // No fake controls: nothing behind the flag is drawn.
  expect(screen.queryByRole("region", { name: "Chat" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Default model" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(screen.queryByRole("region", { name: "my-helper" })).toBeNull();
});

it("retries one failed block without taking the others down", async () => {
  let attempts = 0;
  const api = {
    ...fakeApi().api,
    loadModes: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new PlatformApiError(500, {
          code: "service_unavailable",
          message: "boom",
          details: {},
          request_id: "",
        });
      }
      return modesPage();
    },
  } as AgentModesApi;
  renderSection({ api });

  expect(await screen.findByText("Could not load Modes")).toBeTruthy();
  // The blocks that answered still render.
  expect(within(cardLike("my-helper")).getByRole("switch", { name: "Enable my-helper" })).toBeTruthy();

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  });

  expect(await screen.findByRole("region", { name: "Chat" })).toBeTruthy();
  expect(screen.queryByText("Could not load Modes")).toBeNull();
});

it("shows the callout plus a warning when only one route is off", async () => {
  const api = {
    ...fakeApi().api,
    loadAgents: () =>
      Promise.reject(
        new PlatformApiError(404, {
          code: "not_found",
          message: "Not found",
          details: {},
          request_id: "",
        }),
      ),
  } as AgentModesApi;
  renderSection({ api });

  expect(await screen.findByTestId("agent-modes-flag-off")).toBeTruthy();
  expect(
    screen.getByText(
      "Part of this section is not available on this deployment yet, so it is left out.",
    ),
  ).toBeTruthy();
  // The route that answered keeps its controls.
  expect(await screen.findByRole("region", { name: "Chat" })).toBeTruthy();
});

/** A region by its aria-label, for re-querying after a reload. */
function cardLike(name: string): HTMLElement {
  return screen.getByRole("region", { name });
}
