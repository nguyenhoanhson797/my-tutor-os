import React from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import AgentBackendsSection from "@/features/settings/sections/agent/AgentBackendsSection";
import { parseAgentBackendsFlag } from "@/lib/agent-backends";
import { PlatformApiError } from "@/shared/api/platform";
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

/** Answer by route: the section reads the settings and the backends. */
function byRoute(
  settings: unknown,
  backends: unknown,
  put?: unknown,
) {
  const value = (source: unknown) =>
    typeof source === "function" ? (source as () => unknown)() : source;
  mocks.platformFetch.mockImplementation((input: unknown, init?: unknown) => {
    const [url, request] = [input, init] as FetchArgs;
    const method = (request?.method ?? "GET").toUpperCase();
    if (url === "/agent/settings" && method === "PUT") {
      if (put === undefined) throw new Error("unexpected PUT /agent/settings");
      return Promise.resolve(value(put));
    }
    if (url === "/agent/settings") return Promise.resolve(value(settings));
    if (url === "/agent/backends") return Promise.resolve(value(backends));
    throw new Error(`unexpected fetch ${String(url)}`);
  });
}

function row(label: string): HTMLElement {
  const node = screen.getByText(label).closest("li");
  if (!node) throw new Error(`No row for ${label}`);
  return node as HTMLElement;
}

function pickerFor(label: string): HTMLSelectElement {
  const picker = within(row(label)).queryByRole("combobox");
  if (!picker) throw new Error(`No picker for ${label}`);
  return picker as HTMLSelectElement;
}

function putBody(call: number): Record<string, unknown> {
  const args = mocks.platformFetch.mock.calls.filter(
    ([url, init]) =>
      url === "/agent/settings" &&
      String((init as { method?: string } | undefined)?.method ?? "").toUpperCase() ===
        "PUT",
  ) as FetchArgs[];
  const [, init] = args[call];
  return (init as { body: Record<string, unknown> }).body;
}

it("reads the real /agent/backends route and offers Claude with its own model", async () => {
  byRoute(settingsDefault, fixture);
  render(<AgentBackendsSection />);

  expect(
    await screen.findByText(
      "The tutor runs on Claude Code with the model set in the app.",
    ),
  ).toBeTruthy();
  const claude = within(row("Claude Code"));
  expect(claude.getByText("Detected — uses your own account")).toBeTruthy();
  expect(claude.getByText("Runs on your own install and sign-in.")).toBeTruthy();

  const picker = pickerFor("Claude Code");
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
  byRoute(settingsDefault, fixture, settingsCliClaude);
  render(<AgentBackendsSection />);
  await screen.findByText("The tutor runs on Claude Code with the model set in the app.");

  fireEvent.click(within(row("Claude Code")).getByRole("button", { name: "Use for tutoring" }));

  await screen.findByText("Used by your tutor");
  expect(putBody(0)).toEqual({
    tutor_backend: { kind: "cli", id: "claude", model: null },
  });
  expect(
    within(row("Claude Code")).getByRole("button", {
      name: "Use the API provider instead",
    }),
  ).toBeTruthy();
  expect(mocks.platformFetch).toHaveBeenCalledWith(
    "/agent/settings",
    expect.objectContaining({ method: "PUT" }),
  );
});

it("shows a saved choice when the settings already name the backend", async () => {
  byRoute(settingsCliClaude, fixture);
  render(<AgentBackendsSection />);

  expect(await screen.findByText("Used by your tutor")).toBeTruthy();
  expect(
    within(row("Claude Code")).getByRole("button", {
      name: "Use the API provider instead",
    }),
  ).toBeTruthy();
  // The choice is already saved: the row's save waits for a change.
  expect(
    within(row("Claude Code")).getByRole("button", { name: "Use for tutoring" }),
  ).toHaveProperty("disabled", true);
});

it("switches back to the API provider", async () => {
  byRoute(settingsCliClaude, fixture, settingsDefault);
  render(<AgentBackendsSection />);
  await screen.findByText("Used by your tutor");

  fireEvent.click(
    within(row("Claude Code")).getByRole("button", {
      name: "Use the API provider instead",
    }),
  );

  await waitFor(() => expect(screen.queryByText("Used by your tutor")).toBeNull());
  expect(putBody(0)).toEqual({ tutor_backend: { kind: "provider" } });
});

it("words the server's refusal with the field reason it sent", async () => {
  byRoute(settingsDefault, fixture, () => {
    throw new PlatformApiError(422, {
      code: "validation_error",
      message: "Check the highlighted fields.",
      details: { fields: { tutor_backend: "unknown_model" } },
      request_id: "",
    });
  });
  render(<AgentBackendsSection />);
  await screen.findByText("The tutor runs on Claude Code with the model set in the app.");

  fireEvent.click(within(row("Claude Code")).getByRole("button", { name: "Use for tutoring" }));

  expect(
    await screen.findByText(
      "That model was not reported by Claude Code. Reopen Settings and try again.",
    ),
  ).toBeTruthy();
  // The refusal is the row's own; the saved choice is unchanged.
  expect(screen.queryByText("Used by your tutor")).toBeNull();
});

it("shows a future ACP model list as a real choice: pick a model, then save it", async () => {
  byRoute(settingsDefault, futureAcp, settingsCliClaude);
  render(<AgentBackendsSection />);
  await screen.findByText("Native models reported by Claude Code.");

  const picker = pickerFor("Claude Code");
  expect(picker.disabled).toBe(false);
  expect([...picker.options].map((option) => option.value)).toEqual([
    "",
    "claude-sonnet-4-5",
    "claude-opus-4-1",
  ]);
  // No model chosen yet: the save waits.
  expect(
    within(row("Claude Code")).getByRole("button", { name: "Use for tutoring" }),
  ).toHaveProperty("disabled", true);

  fireEvent.change(picker, { target: { value: "claude-opus-4-1" } });
  fireEvent.click(within(row("Claude Code")).getByRole("button", { name: "Use for tutoring" }));

  await screen.findByText("Used by your tutor");
  expect(putBody(0)).toEqual({
    tutor_backend: { kind: "cli", id: "claude", model: "claude-opus-4-1" },
  });
});

it("shows Codex as waiting on OpenAI, with native models in a disabled preview", async () => {
  byRoute(settingsDefault, fixture);
  render(<AgentBackendsSection />);
  await screen.findByText("Waiting on OpenAI");

  const codex = within(row("Codex"));
  expect(
    codex.getByText(
      "Automated tutor sessions stay off until OpenAI confirms Sign in with ChatGPT.",
    ),
  ).toBeTruthy();
  expect(codex.queryByRole("alert")).toBeNull();
  expect(codex.queryByRole("button", { name: "Use for tutoring" })).toBeNull();

  const picker = pickerFor("Codex");
  expect(picker.disabled).toBe(true);
  expect([...picker.options].map((option) => option.value)).toEqual([
    "gpt-5.5",
    "gpt-5.5-mini",
  ]);
  expect(picker.value).toBe("gpt-5.5");
  expect(
    codex.getByText("Preview — this choice is not saved yet."),
  ).toBeTruthy();
});

it("renders Antigravity as the CLI path the app drives, with ACP closed beside it", async () => {
  byRoute(settingsDefault, fixture);
  render(<AgentBackendsSection />);
  await screen.findByText("Waiting on OpenAI");

  const antigravity = within(row("Antigravity CLI"));
  // The shipped driver runs `agy -p`: the CLI path is selectable, and the row
  // says which mode is closed instead of blocking the whole backend.
  expect(antigravity.getByText("Detected — uses your own account")).toBeTruthy();
  expect(antigravity.getByText("CLI mode only — ACP needs a human.")).toBeTruthy();
  expect(antigravity.getByText("Version 1.4.2")).toBeTruthy();
  // null sign-in is not read as signed out.
  expect(antigravity.queryByText("Signed out")).toBeNull();
  // The tutor may run on it with the tool's own model.
  const picker = pickerFor("Antigravity CLI");
  expect(picker.disabled).toBe(false);
  expect([...picker.options].map((option) => option.textContent)).toEqual([
    "Use Antigravity CLI's own model",
  ]);
});

it("words a signed-out Antigravity CLI as signed out, with the mode note", async () => {
  byRoute(settingsDefault, installStates);
  render(<AgentBackendsSection />);
  await screen.findByText("Not installed on this computer");

  const antigravity = within(row("Antigravity CLI"));
  expect(antigravity.getByText("Signed out")).toBeTruthy();
  expect(
    antigravity.getByText(
      "Sign in to Antigravity CLI on this computer, then reopen Settings.",
    ),
  ).toBeTruthy();
  expect(antigravity.getByText("CLI mode only — ACP needs a human.")).toBeTruthy();
  expect(antigravity.queryByRole("combobox")).toBeNull();
  expect(antigravity.queryByRole("button", { name: "Use for tutoring" })).toBeNull();
});

it("words a missing Antigravity CLI as not installed, with the mode note", async () => {
  byRoute(settingsDefault, errorFixture);
  render(<AgentBackendsSection />);
  await screen.findByText("Couldn't read Codex.");

  const antigravity = within(row("Antigravity CLI"));
  expect(antigravity.getByText("Not installed on this computer")).toBeTruthy();
  expect(
    antigravity.getByText(
      "Install Antigravity CLI from its official installer, then reopen Settings.",
    ),
  ).toBeTruthy();
  expect(antigravity.getByText("CLI mode only — ACP needs a human.")).toBeTruthy();
  expect(antigravity.queryByRole("combobox")).toBeNull();
  expect(antigravity.queryByRole("button", { name: "Use for tutoring" })).toBeNull();
});

it("disables opencode with a provider guard and shows none of its models", async () => {
  byRoute(settingsDefault, fixture);
  render(<AgentBackendsSection />);
  await screen.findByText("Waiting on OpenAI");

  const opencode = within(row("opencode"));
  expect(opencode.getByText("Check providers")).toBeTruthy();
  expect(
    opencode.getByText(
      "Connect an approved provider in opencode, then reopen Settings.",
    ),
  ).toBeTruthy();
  expect(opencode.queryByRole("combobox")).toBeNull();
  expect(opencode.queryByRole("button", { name: "Use for tutoring" })).toBeNull();
  expect(opencode.queryByText("aibox/ds/deepseek-flash")).toBeNull();
  expect(opencode.queryByText("ltn/claude-opus-5-5")).toBeNull();
});

it("says a missing tool is not installed and offers no picker", async () => {
  byRoute(settingsDefault, installStates);
  render(<AgentBackendsSection />);
  await screen.findByText("Not installed on this computer");

  const claude = within(row("Claude Code"));
  expect(
    claude.getByText(
      "Install Claude Code from its official installer, then reopen Settings.",
    ),
  ).toBeTruthy();
  expect(claude.queryByRole("combobox")).toBeNull();
  expect(claude.queryByRole("button", { name: "Use for tutoring" })).toBeNull();
});

it("shows no picker at all when the tool is signed out", async () => {
  byRoute(settingsDefault, installStates);
  render(<AgentBackendsSection />);
  // The codex row's own copy: another row may be signed out too.
  await screen.findByText("Sign in to Codex on this computer, then reopen Settings.");

  const codex = within(row("Codex"));
  expect(
    codex.getByText("Sign in to Codex on this computer, then reopen Settings."),
  ).toBeTruthy();
  // The fixture still carries a model list; the signed-out row must not offer it.
  expect(codex.queryByRole("combobox")).toBeNull();
});

it("treats null sign-in as unknown, keeps the server's available answer, and retries", async () => {
  byRoute(settingsDefault, unknownSignIn);
  render(<AgentBackendsSection />);

  expect(await screen.findByText("Sign-in unknown")).toBeTruthy();
  const claude = within(row("Claude Code"));
  expect(
    claude.getByText("Couldn't confirm Claude Code's sign-in. Try again."),
  ).toBeTruthy();
  expect(claude.getByRole("button", { name: "Try again" })).toBeTruthy();
  expect(claude.queryByRole("combobox")).toBeNull();
  expect(claude.queryByText("Signed out")).toBeNull();
});

it("keeps the other rows usable when one backend cannot be read, and retries it", async () => {
  let backendLoads = 0;
  byRoute(
    settingsDefault,
    () => (backendLoads++ === 0 ? errorFixture : fixture),
  );
  render(<AgentBackendsSection />);

  expect(await screen.findByText("Couldn't read Codex.")).toBeTruthy();
  const codex = within(row("Codex"));
  expect(codex.queryByRole("combobox")).toBeNull();
  expect(screen.getByText("Claude Code")).toBeTruthy();
  expect(screen.getByText("opencode")).toBeTruthy();

  fireEvent.click(codex.getByRole("button", { name: "Try again" }));

  expect(await screen.findByText("Waiting on OpenAI")).toBeTruthy();
  expect(pickerFor("Codex").value).toBe("gpt-5.5");
});

it("offers one retry when the whole read fails", async () => {
  mocks.platformFetch.mockRejectedValueOnce(new Error("boom"));
  render(<AgentBackendsSection />);

  const alert = await screen.findByRole("alert");
  expect(
    within(alert).getByText(
      "We couldn't read the AI tools installed on this computer.",
    ),
  ).toBeTruthy();
  expect(
    within(alert).getByRole("button", { name: "Try again" }),
  ).toBeTruthy();
});

it("renders nothing when the backend route is not mounted", async () => {
  byRoute(settingsDefault, () => {
    throw new PlatformApiError(404, {
      code: "not_found",
      message: "Not found",
      details: {},
      request_id: "",
    });
  });
  const { container } = render(<AgentBackendsSection />);

  await waitFor(() => expect(container.firstChild).toBeNull());
});

it("has no provider, key or model-id field for these tools", async () => {
  byRoute(settingsDefault, fixture);
  render(<AgentBackendsSection />);
  await screen.findByText("Waiting on OpenAI");

  // The only controls are pickers and buttons; no text or key input anywhere.
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(document.querySelector('input[type="password"]')).toBeNull();
});

it("shows a quiet empty state when no tool was detected", async () => {
  byRoute(settingsDefault, { backends: [] });
  render(<AgentBackendsSection />);

  expect(
    await screen.findByText("No AI tools were detected on this computer."),
  ).toBeTruthy();
});

it("keeps the web flag off unless a build opts in", () => {
  expect(parseAgentBackendsFlag(undefined)).toBe(false);
  expect(parseAgentBackendsFlag("")).toBe(false);
  expect(parseAgentBackendsFlag("0")).toBe(false);
  expect(parseAgentBackendsFlag("1")).toBe(true);
  expect(parseAgentBackendsFlag("true")).toBe(true);
});
