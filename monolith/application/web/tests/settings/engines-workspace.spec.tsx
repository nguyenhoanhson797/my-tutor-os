import React, { useState } from "react";
import { act } from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import EnginesWorkspace from "@/features/settings/sections/agent/EnginesWorkspace";
import { parseAgentBackendsFlag } from "@/lib/agent-backends";
import { PlatformApiError } from "@/shared/api/platform";
import type { AgentSettings } from "@/lib/agent-settings";
import fixture from "../fixtures/agent-backends.json";
import settingsDefault from "../fixtures/agent-settings-default.json";
import settingsCliClaude from "../fixtures/agent-settings-cli-claude.json";
import errorFixture from "../fixtures/agent-backends-error.json";
import futureAcp from "../fixtures/agent-backends-future-acp.json";
import installStates from "../fixtures/agent-backends-install-states.json";
import unknownSignIn from "../fixtures/agent-backends-unknown-sign-in.json";

const mocks = vi.hoisted(() => ({ platformFetch: vi.fn() }));

vi.mock("@/shared/api/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return {
    ...actual,
    platformFetch: (...args: unknown[]) => mocks.platformFetch(...args),
  };
});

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

beforeEach(() => {
  mocks.platformFetch.mockReset();
});

type FetchArgs = [string, { method?: string } | undefined];

const prefsPayload = {
  prefs: {},
  provider_prefs: { enabled: true, display_name: null },
};

/** Answer by route: the workspace reads backends, prefs and profiles, and writes choices. */
function byRoute(
  settings: unknown,
  backends: unknown,
  options?: {
    settingsPut?: unknown;
    prefsPut?: unknown;
    prefs?: unknown;
    providers?: unknown;
    providerCreate?: unknown;
    providerUpdate?: unknown;
    providerKey?: unknown;
    providerModels?: unknown;
    providerDelete?: unknown;
  },
) {
  const value = (source: unknown) =>
    typeof source === "function" ? (source as () => unknown)() : source;
  mocks.platformFetch.mockImplementation((input: unknown, init?: unknown) => {
    const [url, request] = [input, init] as FetchArgs;
    const method = (request?.method ?? "GET").toUpperCase();
    if (url === "/agent/settings" && method === "PUT") {
      if (options?.settingsPut === undefined) throw new Error("unexpected PUT /agent/settings");
      return Promise.resolve(value(options.settingsPut));
    }
    if (url === "/agent/settings") return Promise.resolve(value(settings));
    if (url === "/agent/backends") return Promise.resolve(value(backends));
    if (url.endsWith("/prefs") && url.startsWith("/agent/backends/") && method === "PUT") {
      if (options?.prefsPut === undefined) throw new Error("unexpected PUT backend prefs");
      return Promise.resolve(value(options.prefsPut));
    }
    if (url === "/agent/backends/prefs") return Promise.resolve(value(options?.prefs ?? prefsPayload));
    if (url === "/agent/providers" && method === "POST") {
      if (options?.providerCreate === undefined) throw new Error("unexpected POST /agent/providers");
      return Promise.resolve(value(options.providerCreate));
    }
    if (url === "/agent/providers") {
      return Promise.resolve(value(options?.providers ?? { providers: [] }));
    }
    if (url.endsWith("/models") && url.startsWith("/agent/providers/") && method === "PUT") {
      if (options?.providerModels === undefined) throw new Error("unexpected PUT profile models");
      return Promise.resolve(value(options.providerModels));
    }
    if (url.endsWith("/key") && url.startsWith("/agent/providers/") && method === "PUT") {
      if (options?.providerKey === undefined) throw new Error("unexpected PUT profile key");
      return Promise.resolve(value(options.providerKey));
    }
    if (url.startsWith("/agent/providers/") && method === "PATCH") {
      if (options?.providerUpdate === undefined) throw new Error("unexpected PATCH profile");
      return Promise.resolve(value(options.providerUpdate));
    }
    if (url.startsWith("/agent/providers/") && method === "DELETE") {
      if (options?.providerDelete === undefined) throw new Error("unexpected DELETE profile");
      return Promise.resolve(value(options.providerDelete));
    }
    throw new Error(`unexpected fetch ${String(url)}`);
  });
}

function engine(id: string): HTMLElement {
  const node = document.querySelector(`[data-engine="${id}"]`);
  if (!node) throw new Error(`No rail row for ${id}`);
  return node as HTMLElement;
}

function selectEngine(id: string): void {
  fireEvent.click(within(engine(id)).getByRole("button"));
}

function detail(id: string): HTMLElement {
  const node = document.querySelector(`[data-engine-detail="${id}"]`);
  if (!node) throw new Error(`No detail pane for ${id}`);
  return node as HTMLElement;
}

function putBodies(url: string): Record<string, unknown>[] {
  return mocks.platformFetch.mock.calls
    .filter(
      ([called, init]) =>
        called === url &&
        String((init as { method?: string } | undefined)?.method ?? "").toUpperCase() === "PUT",
    )
    .map(([, init]) => (init as { body: Record<string, unknown> }).body);
}

function renderWorkspace(settings: unknown = settingsDefault) {
  // The page owns the settings state; a save made here re-renders the workspace
  // with the answer, exactly like the AI & Models page does.
  function Harness() {
    const [current, setCurrent] = useState(settings as AgentSettings);
    return (
      <EnginesWorkspace
        settings={current}
        canEdit={true}
        providerDetail={<p>Provider editor</p>}
        onSettingsSaved={setCurrent}
      />
    );
  }
  const view = render(<Harness />);
  return { view };
}

it("reads the real /agent/backends route and offers Claude with its own model", async () => {
  byRoute(settingsDefault, fixture);
  renderWorkspace();

  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());
  selectEngine("claude");

  expect(
    await screen.findByText(
      "The tutor runs on Claude Code with the model set in the app.",
    ),
  ).toBeTruthy();
  const pane = within(detail("claude"));
  expect(pane.getByText("Detected — uses your own account")).toBeTruthy();
  expect(pane.getByText("Runs on your own install and sign-in.")).toBeTruthy();

  const picker = pane.getByRole("combobox") as HTMLSelectElement;
  expect(picker.disabled).toBe(false);
  expect([...picker.options].map((option) => option.textContent)).toEqual([
    "Use Claude Code's own model",
  ]);
  expect(mocks.platformFetch).toHaveBeenCalledWith(
    "/agent/backends",
    expect.objectContaining({ signal: expect.anything() }),
  );
});

it("saves Claude as the tutor's backend and then shows it as the active choice", async () => {
  byRoute(settingsDefault, fixture, { settingsPut: settingsCliClaude });
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());
  selectEngine("claude");

  await act(async () => {
    fireEvent.click(
      within(detail("claude")).getByRole("button", { name: "Use for tutoring" }),
    );
  });

  await within(engine("claude")).findByText("Tutor");
  expect(putBodies("/agent/settings")[0]).toEqual({
    tutor_backend: { kind: "cli", id: "claude", model: null },
  });
  expect(
    within(detail("claude")).getByRole("button", {
      name: "Use the API provider instead",
    }),
  ).toBeTruthy();
});

it("shows a saved choice when the settings already name the backend", async () => {
  byRoute(settingsCliClaude, fixture);
  renderWorkspace(settingsCliClaude);
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());
  await within(engine("claude")).findByText("Tutor");

  selectEngine("claude");
  const pane = within(detail("claude"));
  expect(
    pane.getByRole("button", { name: "Use the API provider instead" }),
  ).toBeTruthy();
  // The choice is already saved: the pane's save waits for a change.
  expect(pane.getByRole("button", { name: "Use for tutoring" })).toHaveProperty(
    "disabled",
    true,
  );
});

it("switches back to the API provider", async () => {
  byRoute(settingsCliClaude, fixture, { settingsPut: settingsDefault });
  renderWorkspace(settingsCliClaude);
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());
  await within(engine("claude")).findByText("Tutor");

  selectEngine("claude");
  await act(async () => {
    fireEvent.click(
      within(detail("claude")).getByRole("button", {
        name: "Use the API provider instead",
      }),
    );
  });

  await waitFor(() =>
    expect(within(engine("claude")).queryByText("Tutor")).toBeNull(),
  );
  expect(putBodies("/agent/settings")[0]).toEqual({ tutor_backend: { kind: "provider" } });
  // The switch also opens the API provider editor, the one place its settings are edited.
  expect(screen.getByText("Provider editor")).toBeTruthy();
});

it("keeps the API provider editor reachable from the tutor strip without a rail row", async () => {
  byRoute(settingsDefault, fixture);
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  // The rail lists only saved providers and detected tools now.
  expect(document.querySelector('[data-engine="provider"]')).toBeNull();

  selectEngine("claude");
  await screen.findByText("The tutor runs on Claude Code with the model set in the app.");
  expect(screen.queryByText("Provider editor")).toBeNull();

  // Back to the list, then the strip's View config reopens the API provider editor.
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  fireEvent.click(screen.getByRole("button", { name: "View config" }));
  expect(screen.getByText("Provider editor")).toBeTruthy();
  // The old banner is gone, not just reworded.
  expect(screen.queryByText("Tutor uses")).toBeNull();
  expect(screen.queryByRole("button", { name: "Change model" })).toBeNull();
});

it("words the server's refusal with the field reason it sent", async () => {
  byRoute(settingsDefault, fixture, {
    settingsPut: () => {
      throw new PlatformApiError(422, {
        code: "validation_error",
        message: "Check the highlighted fields.",
        details: { fields: { tutor_backend: "unknown_model" } },
        request_id: "",
      });
    },
  });
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());
  selectEngine("claude");

  fireEvent.click(
    within(detail("claude")).getByRole("button", { name: "Use for tutoring" }),
  );

  expect(
    await screen.findByText(
      "That model was not reported by Claude Code. Reopen Settings and try again.",
    ),
  ).toBeTruthy();
  // The refusal is the engine's own; the saved choice is unchanged.
  expect(within(engine("claude")).queryByText("Tutor")).toBeNull();
});

it("shows a future ACP model list as a real choice: pick a model, then save it", async () => {
  byRoute(settingsDefault, futureAcp, { settingsPut: settingsCliClaude });
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());
  selectEngine("claude");
  await within(detail("claude")).findByText(
    "Native models reported by Claude Code.",
  );

  const pane = within(detail("claude"));
  const picker = pane.getByRole("combobox") as HTMLSelectElement;
  expect(picker.disabled).toBe(false);
  expect([...picker.options].map((option) => option.value)).toEqual([
    "",
    "claude-sonnet-4-5",
    "claude-opus-4-1",
  ]);
  // No model chosen yet: the save waits.
  expect(pane.getByRole("button", { name: "Use for tutoring" })).toHaveProperty(
    "disabled",
    true,
  );

  fireEvent.change(picker, { target: { value: "claude-opus-4-1" } });
  await act(async () => {
    fireEvent.click(pane.getByRole("button", { name: "Use for tutoring" }));
  });

  await within(engine("claude")).findByText("Tutor");
  expect(putBodies("/agent/settings")[0]).toEqual({
    tutor_backend: { kind: "cli", id: "claude", model: "claude-opus-4-1" },
  });
});

it("shows Codex as waiting on OpenAI, with native models in a disabled preview", async () => {
  byRoute(settingsDefault, fixture);
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  selectEngine("codex");
  const pane = within(detail("codex"));
  expect(await pane.findByText("Waiting on OpenAI")).toBeTruthy();
  expect(
    pane.getByText(
      "Automated tutor sessions stay off until OpenAI confirms Sign in with ChatGPT.",
    ),
  ).toBeTruthy();
  expect(pane.queryByRole("alert")).toBeNull();
  expect(pane.queryByRole("button", { name: "Use for tutoring" })).toBeNull();

  const picker = pane.getByRole("combobox") as HTMLSelectElement;
  expect(picker.disabled).toBe(true);
  expect([...picker.options].map((option) => option.value)).toEqual([
    "gpt-5.5",
    "gpt-5.5-mini",
  ]);
  expect(picker.value).toBe("gpt-5.5");
  expect(pane.getByText("Preview — this choice is not saved yet.")).toBeTruthy();
});

it("renders Antigravity as the CLI path the app drives, with ACP closed beside it", async () => {
  byRoute(settingsDefault, fixture);
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  // The rail stays compact: the row exists, is offered, and carries no prose.
  const antigravity = within(engine("antigravity"));
  expect(antigravity.getByRole("switch")).toBeTruthy();
  expect(antigravity.queryByText("Detected — uses your own account")).toBeNull();
  expect(antigravity.queryByText("CLI mode only — ACP needs a human.")).toBeNull();
  expect(antigravity.queryByText("Version 1.4.2")).toBeNull();

  // The detail pane says which mode is closed instead of blocking the backend:
  // the shipped driver runs `agy -p`, so the CLI path is selectable.
  selectEngine("antigravity");
  const pane = within(detail("antigravity"));
  expect(await pane.findByText("Detected — uses your own account")).toBeTruthy();
  expect(pane.getByText("CLI mode only — ACP needs a human.")).toBeTruthy();
  // null sign-in is not read as signed out.
  expect(pane.queryByText("Signed out")).toBeNull();
  // The tutor may run on it with the tool's own model.
  const picker = pane.getByRole("combobox") as HTMLSelectElement;
  expect(picker.disabled).toBe(false);
  expect([...picker.options].map((option) => option.textContent)).toEqual([
    "Use Antigravity CLI's own model",
  ]);
});

it("words a signed-out Antigravity CLI as signed out, with the mode note", async () => {
  byRoute(settingsDefault, installStates);
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  selectEngine("antigravity");
  const pane = within(detail("antigravity"));
  expect(await pane.findByText("Signed out")).toBeTruthy();
  expect(
    pane.getByText("Sign in to Antigravity CLI on this computer, then reopen Settings."),
  ).toBeTruthy();
  expect(pane.getByText("CLI mode only — ACP needs a human.")).toBeTruthy();
  expect(pane.queryByRole("combobox")).toBeNull();
  expect(pane.queryByRole("button", { name: "Use for tutoring" })).toBeNull();
});

it("words a missing Antigravity CLI as not installed, with the mode note", async () => {
  byRoute(settingsDefault, errorFixture);
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  selectEngine("antigravity");
  const pane = within(detail("antigravity"));
  expect(await pane.findByText("Not installed on this computer")).toBeTruthy();
  expect(
    pane.getByText("Install Antigravity CLI from its official installer, then reopen Settings."),
  ).toBeTruthy();
  expect(pane.getByText("CLI mode only — ACP needs a human.")).toBeTruthy();
  expect(pane.queryByRole("combobox")).toBeNull();
  expect(pane.queryByRole("button", { name: "Use for tutoring" })).toBeNull();
});

it("disables opencode with a provider guard and shows none of its models", async () => {
  byRoute(settingsDefault, fixture);
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  selectEngine("opencode");
  const pane = within(detail("opencode"));
  expect(await pane.findByText("Check providers")).toBeTruthy();
  expect(
    pane.getByText("Connect an approved provider in opencode, then reopen Settings."),
  ).toBeTruthy();
  expect(pane.queryByRole("combobox")).toBeNull();
  expect(pane.queryByRole("button", { name: "Use for tutoring" })).toBeNull();
  expect(pane.queryByText("aibox/ds/deepseek-flash")).toBeNull();
  expect(pane.queryByText("ltn/claude-opus-5-5")).toBeNull();
});

it("says a missing tool is not installed and offers no picker", async () => {
  byRoute(settingsDefault, installStates);
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  selectEngine("claude");
  const pane = within(detail("claude"));
  expect(await pane.findByText("Not installed on this computer")).toBeTruthy();
  expect(
    pane.getByText("Install Claude Code from its official installer, then reopen Settings."),
  ).toBeTruthy();
  expect(pane.queryByRole("combobox")).toBeNull();
  expect(pane.queryByRole("button", { name: "Use for tutoring" })).toBeNull();
});

it("does not offer an engine that is not installed on this computer", async () => {
  byRoute(settingsDefault, installStates);
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="codex"]')).not.toBeNull());

  // The row stays so its detail can say how to install it; its offer switch waits.
  expect(within(engine("claude")).getByRole("switch")).toHaveProperty("disabled", true);
  expect(within(engine("codex")).getByRole("switch")).toHaveProperty("disabled", false);
});

it("shows no picker at all when the tool is signed out", async () => {
  byRoute(settingsDefault, installStates);
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  selectEngine("codex");
  const pane = within(detail("codex"));
  expect(await pane.findByText("Signed out")).toBeTruthy();
  expect(
    pane.getByText("Sign in to Codex on this computer, then reopen Settings."),
  ).toBeTruthy();
  // The fixture still carries a model list; the signed-out row must not offer it.
  expect(pane.queryByRole("combobox")).toBeNull();
});

it("treats null sign-in as unknown, keeps the server's available answer, and retries", async () => {
  byRoute(settingsDefault, unknownSignIn);
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  selectEngine("claude");
  const pane = within(detail("claude"));
  expect(await pane.findByText("Sign-in unknown")).toBeTruthy();
  expect(
    pane.getByText("Couldn't confirm Claude Code's sign-in. Try again."),
  ).toBeTruthy();
  expect(pane.getByRole("button", { name: "Try again" })).toBeTruthy();
  expect(pane.queryByRole("combobox")).toBeNull();
  expect(pane.queryByText("Signed out")).toBeNull();
});

it("keeps the other rows usable when one backend cannot be read, and retries it", async () => {
  let backendLoads = 0;
  byRoute(settingsDefault, () => (backendLoads++ === 0 ? errorFixture : fixture));
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  selectEngine("codex");
  expect(await screen.findByText("Couldn't read Codex.")).toBeTruthy();
  const pane = within(detail("codex"));
  expect(pane.queryByRole("combobox")).toBeNull();
  expect(within(engine("claude")).getByText("Claude Code")).toBeTruthy();

  await act(async () => {
    fireEvent.click(pane.getByRole("button", { name: "Try again" }));
  });

  // The reload unmounts and remounts the pane, so re-query it afterwards.
  await screen.findAllByText("Waiting on OpenAI", {}, { timeout: 5000 });
  const picker = within(detail("codex")).getByRole("combobox") as HTMLSelectElement;
  expect(picker.value).toBe("gpt-5.5");
});

it("offers one retry when the whole read fails", async () => {
  mocks.platformFetch.mockRejectedValueOnce(new Error("boom"));
  renderWorkspace();

  const alert = await screen.findByRole("alert");
  expect(
    within(alert).getByText(
      "We couldn't read the AI tools installed on this computer.",
    ),
  ).toBeTruthy();
  expect(within(alert).getByRole("button", { name: "Try again" })).toBeTruthy();
});

it("keeps the provider editor and profiles when the backend route is not mounted", async () => {
  byRoute(settingsDefault, () => {
    throw new PlatformApiError(404, {
      code: "not_found",
      message: "Not found",
      details: {},
      request_id: "",
    });
  });
  const { view } = renderWorkspace();

  await waitFor(() => expect(document.querySelector('[data-create-provider="true"]')).not.toBeNull());
  expect(view.container.querySelector('[data-engine="claude"]')).toBeNull();
  // No API provider rail row: the editor is the detail pane, still rendered.
  expect(view.container.querySelector('[data-engine="provider"]')).toBeNull();
  expect(screen.getByText("Provider editor")).toBeTruthy();
  // Its offer switch is inside the editor, and waits while the prefs route is absent.
  const prefs = document.querySelector('[data-provider-prefs="true"]') as HTMLElement;
  expect(within(prefs).getByRole("switch")).toHaveProperty("disabled", true);
  expect(
    screen.getByText(
      "Own-account AI tools are off on this deployment. Your saved providers and the API provider still work.",
    ),
  ).toBeTruthy();
});

it("keeps the API provider offer switch inside its editor", async () => {
  byRoute(settingsDefault, fixture, {
    prefsPut: { prefs: { enabled: false, display_name: null }, tutor_backend: null },
  });
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  const pane = document.querySelector('[data-provider-prefs="true"]') as HTMLElement;
  const name = "Offer API provider in the tutor backend picker";
  expect(within(pane).getByRole("switch", { name }).getAttribute("aria-checked")).toBe("true");

  await act(async () => {
    fireEvent.click(within(pane).getByRole("switch", { name }));
  });

  expect(putBodies("/agent/backends/provider/prefs")[0]).toEqual({ enabled: false });
  await waitFor(() =>
    expect(within(pane).getByRole("switch", { name }).getAttribute("aria-checked")).toBe("false"),
  );
});

it("has no provider, key or model-id field for these tools", async () => {
  byRoute(settingsDefault, fixture);
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  selectEngine("claude");
  const pane = within(detail("claude"));
  await pane.findByText("Detected — uses your own account");

  // The only controls are pickers, name inputs and buttons; no key input anywhere.
  expect(document.querySelector('input[type="password"]')).toBeNull();
});

it("shows a quiet empty state when no tool was detected", async () => {
  byRoute(settingsDefault, { backends: [] });
  renderWorkspace();

  expect(
    await screen.findByText("No AI tools were detected on this computer."),
  ).toBeTruthy();
});

it("the enable toggle offers and withdraws an engine from the tutor backend picker", async () => {
  byRoute(settingsDefault, fixture, {
    prefsPut: {
      prefs: { enabled: false, display_name: null },
      tutor_backend: null,
    },
  });
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  selectEngine("claude");
  await screen.findByText("The tutor runs on Claude Code with the model set in the app.");
  expect(within(detail("claude")).getByRole("combobox")).toBeTruthy();

  const row = within(engine("claude"));
  await act(async () => {
    fireEvent.click(row.getByRole("switch"));
  });

  expect(putBodies("/agent/backends/claude/prefs")[0]).toEqual({ enabled: false });
  expect(await screen.findByText("Turned off — not offered")).toBeTruthy();
  // The withdrawn engine no longer offers the tutor picker.
  await waitFor(() =>
    expect(within(detail("claude")).queryByRole("combobox")).toBeNull(),
  );
});

it("a disable that hits the active engine reports the reset choice", async () => {
  byRoute(settingsCliClaude, fixture, {
    prefsPut: {
      prefs: { enabled: false, display_name: null },
      tutor_backend: { kind: "provider" },
    },
  });
  const saved: { current: AgentSettings | null } = { current: null };
  render(
    <EnginesWorkspace
      settings={settingsCliClaude as AgentSettings}
      canEdit={true}
      providerDetail={<p>Provider editor</p>}
      onSettingsSaved={(next) => {
        saved.current = next;
      }}
    />,
  );
  await screen.findByText(/Tutor endpoint/);

  await act(async () => {
    fireEvent.click(within(engine("claude")).getByRole("switch"));
  });

  await waitFor(() => expect(saved.current).not.toBeNull());
  expect(saved.current?.tutor_backend).toEqual({ kind: "provider" });
});

it("saves a display name and shows it as the row title", async () => {
  byRoute(settingsDefault, fixture, {
    prefsPut: {
      prefs: { enabled: true, display_name: "My Claude" },
      tutor_backend: null,
    },
  });
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-engine="claude"]')).not.toBeNull());

  selectEngine("claude");
  const pane = within(detail("claude"));
  await screen.findByText("The tutor runs on Claude Code with the model set in the app.");

  const name = pane.getByLabelText("Display name") as HTMLInputElement;
  fireEvent.change(name, { target: { value: "My Claude" } });
  await act(async () => {
    fireEvent.blur(name);
  });

  expect(putBodies("/agent/backends/claude/prefs")[0]).toEqual({
    display_name: "My Claude",
  });
  expect(await screen.findByText("My Claude")).toBeTruthy();
});

it("keeps the web flag off unless a build opts in", () => {
  expect(parseAgentBackendsFlag(undefined)).toBe(false);
  expect(parseAgentBackendsFlag("")).toBe(false);
  expect(parseAgentBackendsFlag("0")).toBe(false);
  expect(parseAgentBackendsFlag("1")).toBe(true);
  expect(parseAgentBackendsFlag("true")).toBe(true);
});

// --- personal provider profiles (R1b) --------------------------------------------------------

const PROFILE_ID = "11111111-1111-4111-8111-111111111111";

function profilePayload(overrides: Record<string, unknown> = {}) {
  return {
    providers: [
      {
        id: PROFILE_ID,
        name: "Local Ollama",
        base_url: "http://127.0.0.1:11434/v1",
        enabled: true,
        has_key: true,
        key_last4: "1234",
        key_updated_at: "2026-12-03T00:00:00Z",
        models: [
          {
            model_id: "llama3.1:8b",
            display_name: "Llama 3.1 8B",
            context_window: 128000,
            max_output_tokens: 4096,
            multimodal: false,
            favourite: false,
            hidden: false,
            reasoning_effort: "high",
            extra_params: {},
          },
          {
            model_id: "qwen2.5:7b",
            display_name: null,
            context_window: null,
            max_output_tokens: null,
            multimodal: true,
            favourite: false,
            hidden: false,
            reasoning_effort: null,
            extra_params: {},
          },
        ],
        ...overrides,
      },
    ],
  };
}

function profileRow(id: string): HTMLElement {
  const node = document.querySelector(`[data-profile="${id}"]`);
  if (!node) throw new Error(`No profile row for ${id}`);
  return node as HTMLElement;
}

function selectProfile(id: string): void {
  fireEvent.click(within(profileRow(id)).getByRole("button"));
}

function profileDetail(id: string): HTMLElement {
  const node = document.querySelector(`[data-profile-detail="${id}"]`);
  if (!node) throw new Error(`No profile detail for ${id}`);
  return node as HTMLElement;
}

function postBodies(url: string): Record<string, unknown>[] {
  return mocks.platformFetch.mock.calls
    .filter(
      ([called, init]) =>
        called === url &&
        String((init as { method?: string } | undefined)?.method ?? "").toUpperCase() ===
          "POST",
    )
    .map(([, init]) => (init as { body: Record<string, unknown> }).body);
}

function patchBodies(url: string): Record<string, unknown>[] {
  return mocks.platformFetch.mock.calls
    .filter(
      ([called, init]) =>
        called === url &&
        String((init as { method?: string } | undefined)?.method ?? "").toUpperCase() ===
          "PATCH",
    )
    .map(([, init]) => (init as { body: Record<string, unknown> }).body);
}

it("switches a provider off from its row and sends only the enabled flag", async () => {
  byRoute(settingsDefault, fixture, {
    providers: profilePayload(),
    providerUpdate: { ...profilePayload().providers[0], enabled: false },
  });
  renderWorkspace();

  await waitFor(() => expect(document.querySelector(`[data-profile="${PROFILE_ID}"]`)).not.toBeNull());
  const toggle = within(profileRow(PROFILE_ID)).getByRole("switch", {
    name: "Enable Local Ollama",
  });
  expect(toggle.getAttribute("aria-checked")).toBe("true");

  await act(async () => {
    fireEvent.click(toggle);
  });

  await waitFor(() =>
    expect(
      within(profileRow(PROFILE_ID)).getByRole("switch", { name: "Enable Local Ollama" }).getAttribute(
        "aria-checked",
      ),
    ).toBe("false"),
  );
  expect(patchBodies(`/agent/providers/${PROFILE_ID}`)).toEqual([{ enabled: false }]);
  expect(within(profileRow(PROFILE_ID)).getByRole("img", { name: "Disabled" })).toBeTruthy();
});

it("adds a provider from one row, in a sheet, and selects it", async () => {
  const created = {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Work gateway",
    base_url: "https://api.example.test/v1",
    has_key: false,
    key_last4: null,
    key_updated_at: null,
    models: [],
  };
  byRoute(settingsDefault, fixture, {
    providers: { providers: [] },
    providerCreate: created,
  });
  renderWorkspace();
  await waitFor(() =>
    expect(document.querySelector('[data-create-provider="true"]')).not.toBeNull(),
  );

  // The rail holds one Add provider row; the form lives in a sheet, not in the list.
  const row = document.querySelector('[data-create-provider="true"]') as HTMLElement;
  expect(row.querySelector("form")).toBeNull();
  await act(async () => {
    fireEvent.click(within(row).getByRole("button", { name: "Add provider" }));
  });

  const sheet = await screen.findByRole("dialog", { name: "Add provider" });
  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Next" }));
  });
  fireEvent.change(within(sheet).getByLabelText("Name"), {
    target: { value: "Work gateway" },
  });
  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Next" }));
  });
  fireEvent.change(within(sheet).getByLabelText(/Base URL/), {
    target: { value: "https://api.example.test/v1" },
  });
  await act(async () => {
    fireEvent.click(within(sheet).getByRole("button", { name: "Add instance" }));
  });

  expect(postBodies("/agent/providers")[0]).toEqual({
    name: "Work gateway",
    base_url: "https://api.example.test/v1",
  });
  expect(await screen.findByRole("heading", { name: "Work gateway" })).toBeTruthy();
  expect(profileDetail(created.id)).toBeTruthy();
  expect(within(profileDetail(created.id)).getAllByText("API key").length).toBeGreaterThan(0);
});

it("keeps Add provider as the only add control after a profile exists", async () => {
  byRoute(settingsDefault, fixture, { providers: profilePayload() });
  renderWorkspace();
  await waitFor(() =>
    expect(document.querySelector('[data-profile="11111111-1111-4111-8111-111111111111"]')).not.toBeNull(),
  );

  const yours = screen.getByRole("list", { name: "Your providers" });
  const addRow = document.querySelector('[data-create-provider="true"]') as HTMLElement;
  // The pill lives in the section header now, not as a row inside the list.
  const section = screen.getByRole("heading", { name: "Your providers" }).closest("section");
  expect(section?.contains(addRow)).toBe(true);
  expect(yours.contains(addRow)).toBe(false);
  expect(addRow.querySelector("form")).toBeNull();
  expect(within(addRow).getByRole("button", { name: "Add provider" })).toBeTruthy();
});

it("saves the whole model list with the advanced fields", async () => {
  const updated = profilePayload().providers[0];
  byRoute(settingsDefault, fixture, {
    providers: profilePayload(),
    providerModels: updated,
  });
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-profile="11111111-1111-4111-8111-111111111111"]')).not.toBeNull());
  selectProfile(PROFILE_ID);
  const pane = within(profileDetail(PROFILE_ID));
  // Each model is a compact row; its fields open with Edit.
  await act(async () => {
    fireEvent.click(pane.getAllByRole("button", { name: "Edit" })[0]);
  });

  fireEvent.change(pane.getAllByLabelText(/Context window/)[0], {
    target: { value: "64000" },
  });
  fireEvent.change(pane.getAllByLabelText(/Max output tokens/)[0], {
    target: { value: "2048" },
  });
  fireEvent.change(pane.getAllByLabelText("Reasoning effort")[0], {
    target: { value: "medium" },
  });
  // The detail header switch comes first in the pane; the multimodal toggle is named.
  fireEvent.click(pane.getByRole("switch", { name: "This model accepts images" }));
  fireEvent.change(pane.getAllByLabelText(/Extra params/)[0], {
    target: { value: '{"temperature": 0.2}' },
  });

  await act(async () => {
    fireEvent.click(pane.getByRole("button", { name: "Save models" }));
  });

  const body = putBodies(`/agent/providers/${PROFILE_ID}/models`)[0] as {
    models: Record<string, unknown>[];
  };
  expect(body.models).toHaveLength(2);
  expect(body.models[0]).toMatchObject({
    model_id: "llama3.1:8b",
    context_window: 64000,
    max_output_tokens: 2048,
    multimodal: true,
    reasoning_effort: "medium",
    extra_params: { temperature: 0.2 },
  });
});

it("saves a key without ever showing it again", async () => {
  const updated = {
    ...profilePayload().providers[0],
    has_key: true,
    key_last4: "8888",
    key_updated_at: "2026-12-03T01:00:00Z",
  };
  byRoute(settingsDefault, fixture, {
    providers: profilePayload(),
    providerKey: updated,
  });
  renderWorkspace();
  await waitFor(() => expect(document.querySelector('[data-profile="11111111-1111-4111-8111-111111111111"]')).not.toBeNull());
  selectProfile(PROFILE_ID);
  const pane = within(profileDetail(PROFILE_ID));

  const key = pane.getByLabelText("Replace the key") as HTMLInputElement;
  fireEvent.change(key, { target: { value: "sk-live-99998888" } });
  await act(async () => {
    fireEvent.click(pane.getByRole("button", { name: "Replace key" }));
  });

  expect(putBodies(`/agent/providers/${PROFILE_ID}/key`)[0]).toEqual({
    api_key: "sk-live-99998888",
  });
  expect(await screen.findByText("Key saved ····8888")).toBeTruthy();
  expect(pane.queryByDisplayValue("sk-live-99998888")).toBeNull();
  expect(document.body.textContent).not.toContain("sk-live-99998888");
});

it("lists every profile model in the tutor picker and saves the choice", async () => {
  const activeSettings = {
    ...settingsDefault,
    tutor_backend: {
      kind: "provider",
      profile_id: PROFILE_ID,
      model: "llama3.1:8b",
    },
  };
  const savedSettings = {
    ...settingsDefault,
    tutor_backend: {
      kind: "provider",
      profile_id: PROFILE_ID,
      model: "qwen2.5:7b",
    },
  };
  byRoute(activeSettings, fixture, {
    providers: profilePayload(),
    settingsPut: savedSettings,
  });
  renderWorkspace(activeSettings);
  await waitFor(() => expect(document.querySelector('[data-profile="11111111-1111-4111-8111-111111111111"]')).not.toBeNull());
  expect(within(profileRow(PROFILE_ID)).getByText("Tutor")).toBeTruthy();
  selectProfile(PROFILE_ID);
  const pane = within(profileDetail(PROFILE_ID));

  const picker = pane.getByLabelText("Model for tutoring") as HTMLSelectElement;
  expect([...picker.options].map((option) => option.value)).toEqual([
    "llama3.1:8b",
    "qwen2.5:7b",
  ]);
  fireEvent.change(picker, { target: { value: "qwen2.5:7b" } });
  await act(async () => {
    fireEvent.click(pane.getByRole("button", { name: "Use for tutoring" }));
  });

  expect(putBodies("/agent/settings")[0]).toEqual({
    tutor_backend: { kind: "profile", profile_id: PROFILE_ID, model: "qwen2.5:7b" },
  });
});

it("refuses to delete a profile the tutor uses and keeps it in the rail", async () => {
  const activeSettings = {
    ...settingsDefault,
    tutor_backend: {
      kind: "provider",
      profile_id: PROFILE_ID,
      model: "llama3.1:8b",
    },
  };
  byRoute(activeSettings, fixture, {
    providers: profilePayload(),
    providerDelete: () =>
      Promise.reject(
        new PlatformApiError(422, {
          code: "validation_error",
          message: "The tutor backend uses this profile.",
          details: { fields: { profile: "in_use_by_tutor" } },
          request_id: "",
        }),
      ),
  });
  renderWorkspace(activeSettings);
  await waitFor(() => expect(document.querySelector('[data-profile="11111111-1111-4111-8111-111111111111"]')).not.toBeNull());
  selectProfile(PROFILE_ID);
  const pane = within(profileDetail(PROFILE_ID));

  await act(async () => {
    fireEvent.click(pane.getByRole("button", { name: "Delete provider" }));
  });

  expect(
    await screen.findByText(
      "The tutor backend uses this profile. Change the tutor's provider first.",
    ),
  ).toBeTruthy();
  expect(profileRow(PROFILE_ID)).toBeTruthy();
});

it("compacts the profile detail into Connection and Models, with the default model starred", async () => {
  byRoute(settingsDefault, fixture, { providers: profilePayload() });
  renderWorkspace();
  await waitFor(() => expect(document.querySelector(`[data-profile="${PROFILE_ID}"]`)).not.toBeNull());

  const rail = within(profileRow(PROFILE_ID));
  expect(rail.getByText("Custom · 2 models")).toBeTruthy();
  expect(rail.getByRole("img", { name: "Ready" })).toBeTruthy();

  selectProfile(PROFILE_ID);
  const pane = within(profileDetail(PROFILE_ID));
  expect(pane.getByRole("heading", { name: "Local Ollama" })).toBeTruthy();
  expect(pane.getByText("Custom provider with 2 models")).toBeTruthy();
  expect(pane.getByRole("img", { name: "Ready" })).toBeTruthy();
  expect(pane.getByText("Key saved. The chat can use this provider.")).toBeTruthy();

  // Exactly the two compact sections: the endpoint and its key, then the models.
  expect(pane.getByRole("heading", { name: "Connection" })).toBeTruthy();
  expect(pane.getByRole("heading", { name: "Models" })).toBeTruthy();
  // The tutor's stored default is marked on its model row.
  expect(pane.getByRole("img", { name: "Default model" })).toBeTruthy();

  // Every per-model field is still one Edit away, Advanced included.
  fireEvent.click(pane.getAllByRole("button", { name: "Edit" })[0]);
  for (const label of [
    /^Model id/,
    /^Display name/,
    /^Context window/,
    /^Max output tokens/,
    /^Reasoning effort/,
  ]) {
    expect(pane.getByLabelText(label)).toBeTruthy();
  }
  expect(pane.getByRole("switch", { name: "This model accepts images" })).toBeTruthy();
  expect(pane.getByRole("switch", { name: "Favourite" })).toBeTruthy();
  expect(pane.getByRole("switch", { name: "Chat picker" })).toBeTruthy();
  expect(pane.getByText("Advanced")).toBeTruthy();

  // The Saved pill shows only because a key exists, and the key save is primary.
  expect(pane.getByText("Saved")).toBeTruthy();
  expect(pane.getByRole("button", { name: "Replace key" }).className).toContain("bg-primary");
  // Back is hidden at the xl two-pane width but stays in the DOM for narrow layouts.
  expect(pane.getByRole("button", { name: "Back" }).className).toContain("xl:hidden");
});

it("uses the singular model wording for a one-model profile detail", async () => {
  const oneModel = profilePayload({
    models: [profilePayload().providers[0].models[0]],
  });
  byRoute(settingsDefault, fixture, { providers: oneModel });
  renderWorkspace();
  await waitFor(() => expect(document.querySelector(`[data-profile="${PROFILE_ID}"]`)).not.toBeNull());
  selectProfile(PROFILE_ID);
  const pane = within(profileDetail(PROFILE_ID));
  expect(pane.getByText("Custom provider with 1 model")).toBeTruthy();
  expect(pane.getByRole("img", { name: "Default model" })).toBeTruthy();
});

it("words a keyless profile as needing setup, with no Saved pill", async () => {
  byRoute(settingsDefault, fixture, {
    providers: profilePayload({ has_key: false, key_last4: null, key_updated_at: null }),
  });
  renderWorkspace();
  await waitFor(() => expect(document.querySelector(`[data-profile="${PROFILE_ID}"]`)).not.toBeNull());
  expect(within(profileRow(PROFILE_ID)).getByRole("img", { name: "Needs setup" })).toBeTruthy();

  selectProfile(PROFILE_ID);
  const pane = within(profileDetail(PROFILE_ID));
  expect(pane.getByRole("img", { name: "Needs setup" })).toBeTruthy();
  expect(
    pane.getByText("Key missing. Save a key before the chat can use this provider."),
  ).toBeTruthy();
  expect(pane.queryByText("Saved")).toBeNull();
  expect(pane.getAllByText("No key saved yet").length).toBeGreaterThan(0);
});

it("toggles the profile from the detail header switch with the rail handler", async () => {
  byRoute(settingsDefault, fixture, {
    providers: profilePayload(),
    providerUpdate: { ...profilePayload().providers[0], enabled: false },
  });
  renderWorkspace();
  await waitFor(() => expect(document.querySelector(`[data-profile="${PROFILE_ID}"]`)).not.toBeNull());
  selectProfile(PROFILE_ID);
  const pane = within(profileDetail(PROFILE_ID));

  const toggle = pane.getByRole("switch", { name: "Enable Local Ollama" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(toggle.className).toContain("h-6");
  expect(toggle.className).toContain("w-11");

  await act(async () => {
    fireEvent.click(toggle);
  });

  await waitFor(() => expect(patchBodies(`/agent/providers/${PROFILE_ID}`)).toEqual([{ enabled: false }]));
  await waitFor(() =>
    expect(within(profileDetail(PROFILE_ID)).getByRole("img", { name: "Disabled" })).toBeTruthy(),
  );
});

function tutorStrip(): HTMLElement {
  const node = document.querySelector('[data-tutor-strip="true"]');
  if (!node) throw new Error("No tutor strip");
  return node as HTMLElement;
}

it("names the API provider on the tutor strip with the label the Provider select uses", async () => {
  const withProvider = {
    ...settingsDefault,
    provider: "openai",
    model: "gpt-4.1-mini",
    providers: [{ id: "openai", label: "OpenAI", models: ["gpt-4.1-mini"] }],
  };
  byRoute(withProvider, fixture);
  renderWorkspace(withProvider);
  await screen.findByText(/Tutor endpoint/);

  const strip = tutorStrip();
  expect(strip.textContent).toContain("OpenAI");
  expect(strip.textContent).not.toContain("openai");
  expect(strip.querySelector(".font-strong")?.textContent).toBe("OpenAI");
});

it("keeps a workspace provider label that differs from its id on the tutor strip", async () => {
  const withCustomLabel = {
    ...settingsDefault,
    provider: "openai",
    model: "gpt-4.1-mini",
    providers: [{ id: "openai", label: "OpenAI (workspace)", models: ["gpt-4.1-mini"] }],
  };
  byRoute(withCustomLabel, fixture);
  renderWorkspace(withCustomLabel);
  await screen.findByText(/Tutor endpoint/);

  const strip = tutorStrip();
  expect(strip.textContent).toContain("OpenAI (workspace)");
  expect(strip.textContent).not.toContain("openai");
  expect(strip.querySelector(".font-strong")?.textContent).toBe("OpenAI (workspace)");
});

it("falls back to the built-in catalog label when settings list no providers", async () => {
  const withoutProviders = {
    ...settingsDefault,
    provider: "openai",
    model: "gpt-4.1-mini",
    providers: null,
  };
  byRoute(withoutProviders, fixture);
  renderWorkspace(withoutProviders);
  await screen.findByText(/Tutor endpoint/);

  const strip = tutorStrip();
  expect(strip.textContent).toContain("OpenAI");
  expect(strip.textContent).not.toContain("openai");
  expect(strip.querySelector(".font-strong")?.textContent).toBe("OpenAI");
});
