import React from "react";
import { act } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import ProviderCreateCard from "@/features/settings/sections/agent/ProviderCreateCard";
import ProfileModelsEditor from "@/features/settings/sections/agent/ProfileModelsEditor";
import type { ProviderProfile } from "@/lib/agent-settings";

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
  vi.clearAllMocks();
});

const profile: ProviderProfile = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Local Ollama",
  base_url: "http://127.0.0.1:11434/v1",
  enabled: true,
  has_key: true,
  key_last4: "1234",
  key_updated_at: null,
  models: [
    {
      model_id: "llama3.1:8b",
      display_name: null,
      context_window: 128000,
      max_output_tokens: 4096,
      multimodal: false,
      favourite: false,
      hidden: false,
      reasoning_effort: null,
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
};

it("disables the known-provider mode and words why on hover", async () => {
  const onCreate = vi.fn();
  render(<ProviderCreateCard canEdit={true} onCreate={onCreate} />);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Add provider" }));
  });
  const sheet = await screen.findByRole("dialog", { name: "Add provider" });
  const known = within(sheet).getByRole("button", { name: /Known provider/ });

  expect(known).toHaveProperty("disabled", true);
  // The reason shows in the shared tooltip, not a native title attribute.
  expect(known.getAttribute("title")).toBeNull();
  expect(
    within(sheet).getByText("A saved provider has no provider type yet. Use a custom endpoint."),
  ).toBeTruthy();
  expect(within(sheet).getByRole("button", { name: /Custom endpoint/ })).toHaveProperty(
    "disabled",
    false,
  );
});

it("moves a model row with its arrow controls", async () => {
  render(
    <ProfileModelsEditor
      profile={profile}
      canEdit={true}
      onSaveModels={vi.fn()}
      onSaved={vi.fn()}
    />,
  );

  const ids = () =>
    Array.from(document.querySelectorAll(".font-mono.text-size-caption")).map(
      (node) => node.textContent,
    );
  expect(ids()).toEqual(["llama3.1:8b", "qwen2.5:7b"]);

  const moveDown = screen.getAllByRole("button", { name: "Move down" })[0];
  await act(async () => {
    fireEvent.click(moveDown);
  });
  expect(ids()).toEqual(["qwen2.5:7b", "llama3.1:8b"]);
});
