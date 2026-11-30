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

it("reads the real /agent/backends route and shows Claude's ACP-only state with no model list", async () => {
  mocks.platformFetch.mockResolvedValue(fixture);
  render(<AgentBackendsSection />);

  expect(
    await screen.findByText(
      "Claude Code reports its models only when it is connected over ACP.",
    ),
  ).toBeTruthy();
  const claude = within(row("Claude Code"));
  expect(claude.getByText("Connect over ACP")).toBeTruthy();
  expect(
    claude.getByText("Runs on your own install and sign-in."),
  ).toBeTruthy();

  const picker = pickerFor("Claude Code");
  expect(picker.disabled).toBe(true);
  expect([...picker.options].map((option) => option.textContent)).toEqual([
    "Models appear once the app connects.",
  ]);
  expect(mocks.platformFetch).toHaveBeenCalledWith(
    "/agent/backends",
    expect.objectContaining({ signal: expect.anything() }),
  );
});

it("shows Codex as waiting on OpenAI, with native models in a disabled preview", async () => {
  mocks.platformFetch.mockResolvedValue(fixture);
  render(<AgentBackendsSection />);
  await screen.findByText("Waiting on OpenAI");

  const codex = within(row("Codex"));
  expect(
    codex.getByText(
      "Automated tutor sessions stay off until OpenAI confirms Sign in with ChatGPT.",
    ),
  ).toBeTruthy();
  expect(codex.queryByRole("alert")).toBeNull();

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

it("renders Antigravity as policy-blocked with no picker and null sign-in not read as signed out", async () => {
  mocks.platformFetch.mockResolvedValue(fixture);
  render(<AgentBackendsSection />);
  await screen.findByText("Waiting on OpenAI");

  const antigravity = within(row("Antigravity CLI"));
  expect(antigravity.getByText("Policy blocked")).toBeTruthy();
  expect(
    antigravity.getByText("Not supported for automated tutor sessions."),
  ).toBeTruthy();
  expect(antigravity.getByText("Version 1.4.2")).toBeTruthy();
  expect(antigravity.queryByText("Signed out")).toBeNull();
  expect(antigravity.queryByRole("combobox")).toBeNull();
});

it("disables opencode with a provider guard and shows none of its models", async () => {
  mocks.platformFetch.mockResolvedValue(fixture);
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
  expect(opencode.queryByText("aibox/ds/deepseek-flash")).toBeNull();
  expect(opencode.queryByText("ltn/claude-opus-5-5")).toBeNull();
});

it("says a missing tool is not installed and offers no picker", async () => {
  mocks.platformFetch.mockResolvedValue(installStates);
  render(<AgentBackendsSection />);
  await screen.findByText("Not installed on this computer");

  const claude = within(row("Claude Code"));
  expect(
    claude.getByText(
      "Install Claude Code from its official installer, then reopen Settings.",
    ),
  ).toBeTruthy();
  expect(claude.queryByRole("combobox")).toBeNull();
});

it("shows no picker at all when the tool is signed out", async () => {
  mocks.platformFetch.mockResolvedValue(installStates);
  render(<AgentBackendsSection />);
  await screen.findByText("Signed out");

  const codex = within(row("Codex"));
  expect(
    codex.getByText("Sign in to Codex on this computer, then reopen Settings."),
  ).toBeTruthy();
  // The fixture still carries a model list; the signed-out row must not offer it.
  expect(codex.queryByRole("combobox")).toBeNull();
});

it("treats null sign-in as unknown, keeps the server's available answer, and retries", async () => {
  mocks.platformFetch.mockResolvedValue(unknownSignIn);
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

it("shows a future ACP Claude model list only as a disabled preview", async () => {
  mocks.platformFetch.mockResolvedValue(futureAcp);
  render(<AgentBackendsSection />);

  expect(
    await screen.findByText("Detected — uses your own account"),
  ).toBeTruthy();
  const claude = within(row("Claude Code"));
  expect(
    claude.getByText("Runs on your own install and sign-in."),
  ).toBeTruthy();
  expect(claude.queryByText("Ready to use")).toBeNull();

  const picker = pickerFor("Claude Code");
  expect(picker.disabled).toBe(true);
  expect([...picker.options].map((option) => option.value)).toEqual([
    "claude-sonnet-4-5",
    "claude-opus-4-1",
  ]);
  expect(picker.value).toBe("claude-sonnet-4-5");
  expect(
    claude.getByText("Preview — this choice is not saved yet."),
  ).toBeTruthy();
});

it("keeps the other rows usable when one backend cannot be read, and retries it", async () => {
  mocks.platformFetch
    .mockResolvedValueOnce(errorFixture)
    .mockResolvedValueOnce(fixture);
  render(<AgentBackendsSection />);

  expect(await screen.findByText("Couldn't read Codex.")).toBeTruthy();
  const codex = within(row("Codex"));
  expect(codex.queryByRole("combobox")).toBeNull();
  expect(screen.getByText("Claude Code")).toBeTruthy();
  expect(screen.getByText("opencode")).toBeTruthy();

  fireEvent.click(codex.getByRole("button", { name: "Try again" }));

  expect(await screen.findByText("Waiting on OpenAI")).toBeTruthy();
  expect(pickerFor("Codex").value).toBe("gpt-5.5");
  expect(mocks.platformFetch).toHaveBeenCalledTimes(2);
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
  mocks.platformFetch.mockRejectedValue(
    new PlatformApiError(404, {
      code: "not_found",
      message: "Not found",
      details: {},
      request_id: "",
    }),
  );
  const { container } = render(<AgentBackendsSection />);

  await waitFor(() => expect(container.firstChild).toBeNull());
});

it("has no provider, key or model-id field for these tools", async () => {
  mocks.platformFetch.mockResolvedValue(fixture);
  const { container } = render(<AgentBackendsSection />);
  await screen.findByText("Waiting on OpenAI");

  expect(screen.queryByRole("textbox")).toBeNull();
  expect(container.querySelector('input[type="password"]')).toBeNull();
});

it("shows a quiet empty state when no tool was detected", async () => {
  mocks.platformFetch.mockResolvedValue({ backends: [] });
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
