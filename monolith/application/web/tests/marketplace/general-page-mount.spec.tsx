import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import GeneralSettingsPage from "@/features/settings/sections/GeneralSettingsPage";
import { UiSettingsProvider } from "@/features/settings/store";
import { SettingsProvider, defaultCatalog } from "@/features/settings/store/SettingsStore";

// The other General specs mock next/dynamic away entirely. This one gives it a real lazy
// boundary (React.lazy + Suspense), so the Marketplace card is reached the way the browser
// reaches it: through the page's dynamic import of the card's default export.
vi.mock("next/dynamic", async () => {
  const react = await import("react");
  return {
    default: (loader: () => Promise<{ default: React.ComponentType<object> }>) => {
      const Lazy = react.lazy(loader);
      return function Dynamic(props: object) {
        return react.createElement(react.Suspense, { fallback: null }, react.createElement(Lazy, props));
      };
    },
  };
});
vi.mock("@/features/settings/components/RichCodeBlock", () => ({ default: () => null }));
vi.mock("@/lib/api", () => ({
  apiUrl: (url: string) => url,
  apiFetch: async (url: string) => ({
    ok: true,
    status: 200,
    json: async () => (url === "/api/settings" ? { catalog: defaultCatalog(), ui: {} } : { draft: null }),
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      Object.entries(values ?? {}).reduce(
        (text, [name, value]) => text.split("{{" + name + "}}").join(String(value)),
        key,
      ),
    i18n: { language: "en" },
  }),
}));
vi.mock("@/context/AppShellContext", () => ({
  useAppShell: () => ({
    codeBlockTheme: "github",
    codeBlockShowLineNumbers: true,
    codeBlockWrapLongLines: false,
    setCodeBlockTheme: vi.fn(),
    setCodeBlockShowLineNumbers: vi.fn(),
    setCodeBlockWrapLongLines: vi.fn(),
  }),
}));
vi.mock("@/lib/llm-options", () => ({ invalidateLLMOptionsCache: vi.fn() }));
vi.mock("@/features/runtime-status", () => ({
  RuntimeHealthCard: () => null,
  TurnCoordinationSettings: () => null,
  useRuntimeStatus: () => ({ data: null, refresh: vi.fn() }),
}));

beforeEach(() => {
  localStorage.clear();
});

it("General settings mounts the lazy Marketplace card in place, before About this build", async () => {
  render(
    <SettingsProvider>
      <UiSettingsProvider>
        <GeneralSettingsPage />
      </UiSettingsProvider>
    </SettingsProvider>,
  );

  // No NEXT_PUBLIC_MARKETPLACE_URL in the test environment: the card arrives in its
  // "nothing connected" state, which is what an unconfigured build shows.
  const card = await screen.findByTestId("marketplace-account");
  expect(card).toHaveAttribute("data-phase", "unavailable");
  expect(card).toHaveTextContent("This build has no marketplace connected.");
  expect(screen.getByRole("heading", { name: "Marketplace account" })).toBeInTheDocument();

  const about = await waitFor(() => screen.getByRole("heading", { name: "About this build" }));
  expect(card.compareDocumentPosition(about) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
