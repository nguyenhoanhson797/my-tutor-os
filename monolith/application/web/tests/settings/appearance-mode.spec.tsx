import React, { useEffect } from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import AppearanceSettingsSection from "@/features/settings/sections/AppearanceSettingsSection";
import { UiSettingsProvider } from "@/features/settings/store";
import {
  SettingsProvider,
  defaultCatalog,
  useSettings,
  type SettingsContextValue,
} from "@/features/settings/store/SettingsStore";
import { applyModeToDocument } from "@/shared/design/theme";
import { THEMES, registerTheme, themeHasDark } from "@/shared/design";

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
vi.mock("@/context/AppShellContext", () => ({
  useAppShell: () => shell,
}));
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

beforeEach(() => {
  applyModeToDocument("light");
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/settings")
      return reply({ catalog: defaultCatalog(), ui: { theme: "pop", language: "en" } });
    if (url === "/api/settings/draft" && (init?.method ?? "GET") === "GET")
      return reply({ draft: null });
    return reply({});
  });
});

async function mount() {
  render(
    <SettingsProvider>
      <UiSettingsProvider>
        <Capture />
        <AppearanceSettingsSection />
      </UiSettingsProvider>
    </SettingsProvider>,
  );
  await waitFor(() => expect(settings.catalogEditable).toBe(true));
}

function modeRadio(name: string): HTMLElement {
  return within(screen.getByRole("radiogroup", { name: "Mode" })).getByRole("radio", { name });
}

/** The framed preview canvas of the first tile (Pop, the default). */
function firstPreviewCanvas(): Element {
  const canvas = document.querySelector("[data-preview-canvas]");
  if (!canvas) throw new Error("no theme preview rendered");
  return canvas;
}

/** A light-only theme: the built-in MyTutorOS JSON with its dark set removed. */
function lightOnlyTheme(): Record<string, unknown> {
  const source = JSON.parse(
    readFileSync(path.join(process.cwd(), "shared/design/themes/mytutor.theme.json"), "utf8"),
  ) as Record<string, unknown>;
  delete source.dark;
  return { ...source, id: "paper-light", label: "Paper", description: "A light-only test theme." };
}

it("renders the four theme tiles in picker order", async () => {
  await mount();
  const labels = Array.from(document.querySelectorAll("button[aria-pressed]")).map((tile) =>
    tile.textContent?.trim(),
  );
  expect(labels).toEqual(["Pop", "MyTutorOS", "Friendly", "High contrast"]);
});

it("the mode control is a radio group named Mode with Light, Dark and Match system", async () => {
  await mount();
  const group = screen.getByRole("radiogroup", { name: "Mode" });
  expect(within(group).getAllByRole("radio")).toHaveLength(3);
  expect(modeRadio("Light")).toBeChecked();
  expect(modeRadio("Dark")).toBeEnabled();
  expect(modeRadio("Match system")).toBeEnabled();
});

it("choosing Dark stages the mode and leaves the applied document and storage unchanged", async () => {
  await mount();
  const stored = localStorage.getItem("mytutoros-color-mode");
  fireEvent.click(modeRadio("Dark"));
  await waitFor(() => expect(modeRadio("Dark")).toBeChecked());

  expect(settings.colorMode).toBe("dark");
  expect(settings.hasUnsavedChanges).toBe(true);
  expect(document.documentElement.dataset.mode).toBe("light");
  expect(localStorage.getItem("mytutoros-color-mode")).toBe(stored);
});

it("the theme tiles preview the staged mode", async () => {
  await mount();
  expect(firstPreviewCanvas().getAttribute("fill")).toBe(THEMES.pop.roles.canvas);

  fireEvent.click(modeRadio("Dark"));

  await waitFor(() =>
    expect(firstPreviewCanvas().getAttribute("fill")).toBe(THEMES.pop.dark.roles.canvas),
  );
});

it("a light-only theme disables Dark and Match system, shows the note, and keeps the staged preference", async () => {
  const registered = registerTheme(lightOnlyTheme());
  expect(registered.ok).toBe(true);
  expect(themeHasDark("paper-light")).toBe(false);

  await mount();
  await act(async () => {
    await settings.updateColorMode("dark");
  });
  await act(async () => {
    await settings.updateTheme("paper-light");
  });

  expect(modeRadio("Light")).toBeChecked();
  expect(modeRadio("Dark")).toBeDisabled();
  expect(modeRadio("Match system")).toBeDisabled();
  expect(screen.getByText("This theme has no dark version.")).toBeInTheDocument();

  await act(async () => {
    await settings.updateTheme("pop");
  });

  expect(settings.colorMode).toBe("dark");
  expect(modeRadio("Dark")).toBeChecked();
  expect(modeRadio("Dark")).toBeEnabled();
  expect(screen.queryByText("This theme has no dark version.")).toBeNull();
});
