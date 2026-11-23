import React, { useEffect } from "react";
import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  SettingsProvider,
  defaultCatalog,
  useSettings,
  type SettingsContextValue,
} from "@/features/settings/store/SettingsStore";
import { THEME_STORAGE_KEY } from "@/shared/design/theme";

// A saved account theme wins on load and is written back to the browser as the
// pre-paint cache. Before the first save, the legacy "snow" backend default
// leaves the browser's stored theme in place. Discard always returns the picker
// to the theme that is actually applied.

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  router: { push: vi.fn() },
}));

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/lib/api", () => ({
  apiUrl: (url: string) => url,
  apiFetch: (...args: unknown[]) => mocks.fetch(...args),
}));
vi.mock("next/navigation", () => ({ useRouter: () => mocks.router }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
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

let settings: SettingsContextValue;
function Capture() {
  const value = useSettings();
  useEffect(() => {
    settings = value;
  }, [value]);
  return null;
}

function reply(payload: unknown) {
  return { ok: true, status: 200, json: async () => payload };
}

function backendTheme(theme: string) {
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/settings")
      return reply({ catalog: defaultCatalog(), ui: { theme, language: "en" } });
    if (url === "/api/settings/draft" && (init?.method ?? "GET") === "GET")
      return reply({ draft: null });
    return reply({});
  });
}

async function mount() {
  render(
    <SettingsProvider>
      <Capture />
    </SettingsProvider>,
  );
  await waitFor(() => expect(settings.catalogEditable).toBe(true));
}

beforeEach(() => {
  localStorage.clear();
  mocks.fetch.mockReset();
});

it("shows the saved backend theme over the browser's pre-hydration theme", async () => {
  localStorage.setItem(THEME_STORAGE_KEY, "mytutor");
  backendTheme("friendly");
  await mount();
  expect(settings.theme).toBe("friendly");
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("friendly");
});

it("seeds the picker from the backend when the browser has no stored theme", async () => {
  backendTheme("friendly");
  await mount();
  expect(settings.theme).toBe("friendly");
});

it("keeps the browser theme while the backend still reports the legacy snow default", async () => {
  localStorage.setItem(THEME_STORAGE_KEY, "mytutor");
  backendTheme("snow");
  await mount();
  expect(settings.theme).toBe("mytutor");
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("mytutor");
});

it("discard returns the picker to the applied theme, not the browser's old one", async () => {
  localStorage.setItem(THEME_STORAGE_KEY, "mytutor");
  backendTheme("friendly");
  await mount();
  await act(async () => {
    await settings.updateTheme("pop");
  });
  expect(settings.theme).toBe("pop");

  await act(async () => {
    await settings.discardDraft();
  });
  expect(settings.theme).toBe("friendly");
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("friendly");
});
