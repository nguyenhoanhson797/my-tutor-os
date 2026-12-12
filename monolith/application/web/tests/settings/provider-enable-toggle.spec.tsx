import { act } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { ProfileRailRow } from "@/features/settings/sections/agent/RailCards";
import type { ProviderProfile } from "@/lib/agent-settings";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => String(values[name] ?? ""))
        : key,
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

function profile(overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Local Ollama",
    base_url: "http://127.0.0.1:11434/v1",
    enabled: true,
    has_key: true,
    key_last4: "1234",
    key_updated_at: null,
    models: [],
    ...overrides,
  };
}

function row(p: ProviderProfile, onToggle = vi.fn()) {
  return render(
    <ProfileRailRow
      profile={p}
      selected={false}
      onSelect={vi.fn()}
      active={false}
      canEdit={true}
      busy={false}
      onToggle={onToggle}
    />,
  );
}

it("shows Ready for an enabled profile with its key and a model", () => {
  row(
    profile({
      models: [
        {
          model_id: "llama3",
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
    }),
  );
  expect(screen.getByRole("img", { name: "Ready" })).toBeTruthy();
  expect(screen.getByText("Custom · 1 model")).toBeTruthy();
  const toggle = screen.getByRole("switch", { name: "Enable Local Ollama" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  // The scoped large variant for the provider rails: 44x24.
  expect(toggle.className).toContain("h-6");
  expect(toggle.className).toContain("w-11");
});

it("does not call a profile Ready without a model, and names the missing piece", () => {
  row(profile({ models: [] }));
  expect(screen.queryByRole("img", { name: "Ready" })).toBeNull();
  expect(screen.getByRole("img", { name: "Incomplete" })).toBeTruthy();
  expect(screen.getByText("Custom · 0 models")).toBeTruthy();
});

it("shows Disabled, and the switch off, for a disabled profile", () => {
  row(profile({ enabled: false }));
  expect(screen.getByRole("img", { name: "Disabled" })).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Enable Local Ollama" }).getAttribute("aria-checked")).toBe(
    "false",
  );
  expect(screen.getByText("Disabled", { selector: "span" })).toBeTruthy();
});

it("shows Needs setup for an enabled profile without a key", () => {
  row(profile({ has_key: false }));
  expect(screen.getByRole("img", { name: "Needs setup" })).toBeTruthy();
});

it("sends only the enabled flag when the switch flips, and does not open the row", async () => {
  const onToggle = vi.fn();
  const onSelect = vi.fn();
  render(
    <ProfileRailRow
      profile={profile({ enabled: true })}
      selected={false}
      onSelect={onSelect}
      active={false}
      canEdit={true}
      busy={false}
      onToggle={onToggle}
    />,
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("switch", { name: "Enable Local Ollama" }));
  });

  expect(onToggle).toHaveBeenCalledWith(false);
  expect(onSelect).not.toHaveBeenCalled();
});

it("leaves the switch unusable while a member cannot edit, or while a save is in flight", () => {
  const { unmount } = render(
    <ProfileRailRow
      profile={profile()}
      selected={false}
      onSelect={vi.fn()}
      active={false}
      canEdit={false}
      busy={false}
      onToggle={vi.fn()}
    />,
  );
  expect(screen.getByRole("switch", { name: "Enable Local Ollama" })).toHaveProperty("disabled", true);
  unmount();

  render(
    <ProfileRailRow
      profile={profile()}
      selected={false}
      onSelect={vi.fn()}
      active={false}
      canEdit={true}
      busy={true}
      onToggle={vi.fn()}
    />,
  );
  expect(screen.getByRole("switch", { name: "Enable Local Ollama" })).toHaveProperty("disabled", true);
});
