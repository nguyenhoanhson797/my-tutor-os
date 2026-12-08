import React, { useEffect } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  SettingsProvider,
  defaultCatalog,
  useSettings,
  type Catalog,
} from "@/features/settings/store/SettingsStore";
import { ModelsWorkspace } from "@/features/settings/components/ModelsWorkspace";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  router: { push: vi.fn() },
}));
vi.mock("@/lib/api", () => ({
  apiUrl: (url: string) => url,
  apiFetch: (...args: unknown[]) => mocks.fetch(...args),
}));
vi.mock("next/navigation", () => ({ useRouter: () => mocks.router }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en", resolvedLanguage: "en" },
  }),
}));
const shell = {
  codeBlockTheme: "github",
  codeBlockShowLineNumbers: true,
  codeBlockWrapLongLines: false,
  setCodeBlockTheme: vi.fn(),
  setCodeBlockShowLineNumbers: vi.fn(),
  setCodeBlockWrapLongLines: vi.fn(),
};
vi.mock("@/context/AppShellContext", () => ({ useAppShell: () => shell }));
vi.mock("@/lib/llm-options", () => ({ invalidateLLMOptionsCache: vi.fn() }));

let settings: ReturnType<typeof useSettings>;
function Capture() {
  const value = useSettings();
  useEffect(() => {
    settings = value;
  }, [value]);
  return null;
}

function fixture(): Catalog {
  const catalog = defaultCatalog();
  catalog.services.llm = {
    active_profile_id: "llm-first",
    active_model_id: "llm-first-model",
    profiles: ["first", "second"].map((name) => ({
      id: `llm-${name}`,
      name,
      binding: "custom",
      base_url: "https://example.invalid/v1",
      api_key: "test-key",
      api_version: "",
      models: [{ id: `llm-${name}-model`, name, model: `llm-${name}-model` }],
    })),
  };
  return catalog;
}

function reply(payload: unknown) {
  return { ok: true, status: 200, json: async () => payload };
}

beforeEach(() => {
  const live = fixture();
  mocks.fetch.mockImplementation(async (url: string) => {
    if (url === "/api/settings")
      return reply({ catalog: live, ui: { theme: "snow", language: "en" } });
    if (url === "/api/settings/draft") return reply({ draft: null });
    return reply({});
  });
});

async function mount() {
  render(
    <SettingsProvider>
      <Capture />
      <ModelsWorkspace page="llm" />
    </SettingsProvider>,
  );
  await waitFor(() => expect(settings.catalogEditable).toBe(true));
}

it("marks the default row with a static label, not a control", async () => {
  await mount();
  const marker = await screen.findAllByTestId("model-default-marker");
  expect(marker).toHaveLength(1);
  expect(marker[0].tagName).toBe("SPAN");
  expect(within(marker[0]).queryByRole("button")).toBeNull();
});

it("offers an explicit Set as default action on a model that is not the default", async () => {
  await mount();
  const second = await screen.findByRole("button", { name: "second second llm-second-model" });
  fireEvent.click(second);
  const action = await screen.findByRole("button", { name: "Set as default" });
  expect(action.tagName).toBe("BUTTON");
  expect(screen.queryByTestId("model-default-status")).toBeNull();
});
