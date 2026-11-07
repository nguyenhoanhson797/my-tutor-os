import React, { useEffect } from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  SettingsProvider,
  defaultCatalog,
  useSettings,
  type Catalog,
  type SettingsContextValue,
} from "@/features/settings/store/SettingsStore";
import type { ColorMode } from "@/lib/theme";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  router: { push: vi.fn() },
  setColorMode: vi.fn(),
}));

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
// Spy on the applied colour mode while keeping the real storage and document writes.
vi.mock("@/lib/theme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/theme")>();
  return {
    ...actual,
    setColorMode: (mode: ColorMode) => {
      mocks.setColorMode(mode);
      actual.setColorMode(mode);
    },
  };
});

// The enums the backend publishes. A saved payload must be one of these ids.
const contract = JSON.parse(
  readFileSync(path.join(process.cwd(), "contracts/schema/openapi.json"), "utf8"),
).components.schemas as {
  ThemeUpdate: { properties: { theme: { enum: string[] } } };
  UISettingsUpdate: {
    properties: {
      theme: { anyOf: Array<{ enum?: string[] }> };
      color_mode: { anyOf: Array<{ enum?: string[] }> };
    };
  };
};
const contractThemeIds = contract.ThemeUpdate.properties.theme.enum;
const contractUiThemeIds = contract.UISettingsUpdate.properties.theme.anyOf.find(
  (option) => option.enum,
)!.enum!;
const contractColorModes = contract.UISettingsUpdate.properties.color_mode.anyOf.find(
  (option) => option.enum,
)!.enum!;

let settings: SettingsContextValue;
function Capture() {
  const value = useSettings();
  useEffect(() => {
    settings = value;
  }, [value]);
  return null;
}

function reply(payload: unknown, ok = true) {
  return { ok, status: ok ? 200 : 500, json: async () => payload };
}

let live: Catalog;
let loadedUi: Record<string, unknown>;

beforeEach(() => {
  live = defaultCatalog();
  loadedUi = {};
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url === "/api/settings") return reply({ catalog: live, ui: loadedUi });
    if (url === "/api/settings/draft" && method === "GET") return reply({ draft: null });
    if (url === "/api/settings/apply") return reply({ catalog: live });
    return reply({});
  });
});

function uiPutBodies(): Record<string, unknown>[] {
  return mocks.fetch.mock.calls
    .filter(([url, init]) => url === "/api/settings/ui" && init?.method === "PUT")
    .map(([, init]) => JSON.parse(init.body as string));
}

async function mount() {
  render(
    <SettingsProvider>
      <Capture />
    </SettingsProvider>,
  );
  await waitFor(() => expect(settings.catalogEditable).toBe(true));
}

it("starts on the pop default theme and light mode before settings load", () => {
  mocks.fetch.mockImplementation(() => new Promise(() => undefined));
  render(
    <SettingsProvider>
      <Capture />
    </SettingsProvider>,
  );
  expect(settings.theme).toBe("pop");
  expect(settings.colorMode).toBe("light");
});

it("loading a legacy backend theme resolves it to pop and the mode to light", async () => {
  loadedUi = { theme: "dark" };
  await mount();
  expect(settings.theme).toBe("pop");
  expect(settings.colorMode).toBe("light");
});

it("loading a stored color mode keeps it as the staged preference", async () => {
  loadedUi = { theme: "mytutor", color_mode: "system" };
  await mount();
  expect(settings.theme).toBe("mytutor");
  expect(settings.colorMode).toBe("system");
});

it("updateColorMode stages the mode: the draft is dirty and the document does not change", async () => {
  await mount();
  const before = document.documentElement.dataset.mode;

  await act(async () => {
    await settings.updateColorMode("dark");
  });

  expect(settings.colorMode).toBe("dark");
  expect(settings.hasUnsavedChanges).toBe(true);
  expect(mocks.setColorMode).not.toHaveBeenCalled();
  expect(document.documentElement.dataset.mode).toBe(before);
});

it("discard restores the previous mode and does not call setColorMode", async () => {
  await mount();
  await act(async () => {
    await settings.updateColorMode("dark");
  });

  await act(async () => {
    await settings.discardDraft();
  });

  expect(settings.colorMode).toBe("light");
  expect(settings.hasUnsavedChanges).toBe(false);
  expect(mocks.setColorMode).not.toHaveBeenCalled();
});

it("apply sends color_mode in the UI payload and calls setColorMode with the staged mode", async () => {
  await mount();
  await act(async () => {
    await settings.updateColorMode("dark");
  });

  await act(async () => {
    await settings.applyCatalog();
  });

  const [ui] = uiPutBodies();
  expect(ui.color_mode).toBe("dark");
  expect(mocks.setColorMode).toHaveBeenCalledWith("dark");
});

it("saving an unrelated setting with a legacy backend theme sends a valid theme id from the contract", async () => {
  loadedUi = { theme: "snow", language: "en", response_language: "en", color_mode: "light" };
  await mount();

  await act(async () => {
    await settings.updateLanguage("zh");
  });
  await act(async () => {
    await settings.applyCatalog();
  });

  const [ui] = uiPutBodies();
  expect(ui.language).toBe("zh");
  expect(ui.theme).toBe("pop");
  expect(contractThemeIds).toContain(ui.theme);
  expect(contractUiThemeIds).toContain(ui.theme);
  expect(contractColorModes).toContain(ui.color_mode);
});
