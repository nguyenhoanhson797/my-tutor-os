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
import type { ColorMode } from "@/shared/design/theme";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  router: { push: vi.fn() },
  setColorMode: vi.fn(),
  setTheme: vi.fn(),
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
// Spy on the applied theme and colour mode while keeping the real storage and document writes.
vi.mock("@/shared/design/theme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/design/theme")>();
  return {
    ...actual,
    setTheme: (theme: string) => {
      mocks.setTheme(theme);
      actual.setTheme(theme);
    },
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
let storedDraft: unknown;

beforeEach(() => {
  live = defaultCatalog();
  loadedUi = {};
  storedDraft = null;
  localStorage.clear();
  mocks.setColorMode.mockClear();
  mocks.setTheme.mockClear();
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url === "/api/settings") return reply({ catalog: live, ui: loadedUi });
    if (url === "/api/settings/draft" && method === "GET") return reply({ draft: storedDraft });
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

it("a saved account mode wins over the browser's pre-hydration mode", async () => {
  localStorage.setItem("mytutoros-color-mode", "dark");
  loadedUi = { theme: "friendly", color_mode: "light" };
  await mount();
  expect(settings.colorMode).toBe("light");
  expect(mocks.setColorMode).toHaveBeenCalledWith("light");
  expect(localStorage.getItem("mytutoros-color-mode")).toBe("light");
});

it("the legacy snow default leaves the browser's pre-hydration mode alone", async () => {
  localStorage.setItem("mytutoros-color-mode", "dark");
  loadedUi = { theme: "snow", color_mode: "light" };
  await mount();
  expect(settings.colorMode).toBe("dark");
  expect(mocks.setColorMode).not.toHaveBeenCalled();
});

it("updateColorMode stages the mode: the draft is dirty and the document does not change", async () => {
  await mount();
  mocks.setColorMode.mockClear();
  mocks.setTheme.mockClear();
  const before = document.documentElement.dataset.mode;

  await act(async () => {
    await settings.updateColorMode("dark");
  });

  expect(settings.colorMode).toBe("dark");
  expect(settings.hasUnsavedChanges).toBe(true);
  expect(mocks.setColorMode).not.toHaveBeenCalled();
  expect(document.documentElement.dataset.mode).toBe(before);
});

it("discard restores the previous mode and leaves the document and browser storage untouched", async () => {
  await mount();
  mocks.setColorMode.mockClear();
  mocks.setTheme.mockClear();
  const before = {
    mode: document.documentElement.dataset.mode,
    theme: document.documentElement.dataset.theme,
    storedMode: localStorage.getItem("mytutoros-color-mode"),
    storedTheme: localStorage.getItem("mytutoros-theme"),
  };
  await act(async () => {
    await settings.updateColorMode("dark");
  });

  await act(async () => {
    await settings.discardDraft();
  });

  expect(settings.colorMode).toBe("light");
  expect(settings.hasUnsavedChanges).toBe(false);
  expect(mocks.setColorMode).not.toHaveBeenCalled();
  expect(mocks.setTheme).not.toHaveBeenCalled();
  expect(document.documentElement.dataset.mode).toBe(before.mode);
  expect(document.documentElement.dataset.theme).toBe(before.theme);
  expect(localStorage.getItem("mytutoros-color-mode")).toBe(before.storedMode);
  expect(localStorage.getItem("mytutoros-theme")).toBe(before.storedTheme);
});

it("apply sends color_mode in the UI payload and applies the staged mode and theme exactly once", async () => {
  await mount();
  mocks.setColorMode.mockClear();
  mocks.setTheme.mockClear();
  await act(async () => {
    await settings.updateColorMode("dark");
  });

  await act(async () => {
    await settings.applyCatalog();
  });

  const [ui] = uiPutBodies();
  expect(ui.color_mode).toBe("dark");
  expect(mocks.setColorMode).toHaveBeenCalledTimes(1);
  expect(mocks.setColorMode).toHaveBeenCalledWith("dark");
  expect(mocks.setTheme).toHaveBeenCalledTimes(1);
  expect(mocks.setTheme).toHaveBeenCalledWith("pop");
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

it("applying a restored ui draft without color_mode keeps the browser's current mode", async () => {
  localStorage.setItem("mytutoros-color-mode", "dark");
  storedDraft = {
    extensions: {
      ui: {
        theme: "pop",
        language: "en",
        response_language: "en",
        code_block_theme: "github",
        code_block_show_line_numbers: true,
        code_block_wrap_long_lines: false,
      },
    },
  };
  await mount();
  mocks.setColorMode.mockClear();
  mocks.setTheme.mockClear();
  // The draft is restored after the catalog loads; let that request settle.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  await act(async () => {
    await settings.applyCatalog();
  });

  expect(mocks.setColorMode).toHaveBeenCalledTimes(1);
  expect(mocks.setColorMode).toHaveBeenCalledWith("dark");
  expect(localStorage.getItem("mytutoros-color-mode")).toBe("dark");
  expect(document.documentElement.dataset.mode).toBe("dark");
  expect(settings.colorMode).toBe("dark");
});

it("a browser's stored colour mode wins over the backend's legacy default", async () => {
  localStorage.setItem("mytutoros-color-mode", "dark");
  // The legacy snow theme means the account has not saved a UI choice yet.
  loadedUi = { theme: "snow", language: "en", response_language: "en", color_mode: "light" };
  await mount();
  expect(settings.colorMode).toBe("dark");

  await act(async () => {
    await settings.updateLanguage("zh");
  });
  await act(async () => {
    await settings.applyCatalog();
  });

  const [ui] = uiPutBodies();
  expect(ui.color_mode).toBe("dark");
  expect(localStorage.getItem("mytutoros-color-mode")).toBe("dark");
  expect(document.documentElement.dataset.mode).toBe("dark");
});
