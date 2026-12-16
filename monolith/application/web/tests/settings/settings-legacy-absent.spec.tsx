import React, { useEffect } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  SettingsProvider,
  useSettings,
  type SettingsContextValue,
} from "@/features/settings/store/SettingsStore";
import { SettingsAccessProvider } from "@/features/settings/navigation/SettingsAccessProvider";
import { settingsAccessFromAuthStatus } from "@/features/settings/navigation/settings-access";
import { visibleSettingsPages } from "@/features/settings/navigation/settings-pages";
import { useSettingsAccess } from "@/features/settings/navigation/SettingsAccessProvider";
import { DEFAULT_THEME_ID } from "@/shared/design/generated/tokens";
import { THEME_IDS, getStoredTheme } from "@/shared/design/theme";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  router: { push: vi.fn() },
  loadUiPreferences: vi.fn(),
  saveUiPreferences: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  apiUrl: (url: string) => url,
  apiFetch: (...args: unknown[]) => mocks.fetch(...args),
}));
// The account copy of the UI preferences is its own module; the loader and the
// Apply path each ask it. Mocking it keeps this spec about the legacy service.
vi.mock("@/lib/ui-preferences", () => ({
  loadUiPreferences: () => mocks.loadUiPreferences(),
  saveUiPreferences: (...args: unknown[]) => mocks.saveUiPreferences(...args),
}));
vi.mock("@/lib/auth", () => ({
  fetchAuthStatus: async () => ({ enabled: false, authenticated: false }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  usePathname: () => "/settings/general",
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      Object.entries(values ?? {}).reduce(
        (text, [name, value]) => text.split("{{" + name + "}}").join(value),
        key,
      ),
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

const LEGACY_ONLY_KEYS = [
  "connections", "llm", "task-models", "embedding", "search", "voice",
  "multimodal", "tools", "capabilities", "knowledge", "network",
  "data-migration", "status", "attachments", "video-learning", "agent-claude-code",
  "usage", "starters", "about", "appearance",
];
// Appearance was absorbed by General; the rail is the pages that are built.
const KEPT_KEYS = ["general", "memory", "ai-models"];

let settings: SettingsContextValue;
function Capture() {
  const value = useSettings();
  useEffect(() => {
    settings = value;
  }, [value]);
  return null;
}

function Pages() {
  const access = useSettingsAccess();
  return <p data-testid="pages">{visibleSettingsPages(access).map((page) => page.key).join(",")}</p>;
}

const answer = (status: number, body: unknown = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: status === 404 ? "Not Found" : "Server Error",
  json: async () => body,
});

/** The product backend: no legacy settings routes, so each one is a 404. */
function backend(overrides: Record<string, ReturnType<typeof answer>> = {}) {
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    return overrides[key] ?? answer(404, { detail: "Not Found" });
  });
}

function calls(method: string, url: string) {
  return mocks.fetch.mock.calls.filter(
    ([target, init]) => target === url && (init?.method ?? "GET") === method,
  );
}

async function mount(extra: React.ReactNode = null) {
  render(
    <SettingsProvider>
      <SettingsAccessProvider>
        <Capture />
        {extra}
      </SettingsAccessProvider>
    </SettingsProvider>,
  );
  await waitFor(() => expect(settings.settingsLoading).toBe(false));
}

const otherTheme = THEME_IDS.find((id) => id !== DEFAULT_THEME_ID)!;

beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.loadUiPreferences.mockReset();
  mocks.loadUiPreferences.mockResolvedValue(null);
  mocks.saveUiPreferences.mockReset();
  mocks.saveUiPreferences.mockResolvedValue("absent");
  localStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

it("starts the account preference read alongside the legacy probe, not after its 404", async () => {
  let releaseLegacy: (value: ReturnType<typeof answer>) => void = () => undefined;
  const legacyPending = new Promise<ReturnType<typeof answer>>((resolve) => {
    releaseLegacy = resolve;
  });
  mocks.fetch.mockImplementation(async (url: string) => {
    if (url === "/api/settings") return legacyPending;
    return answer(404, { detail: "Not Found" });
  });

  render(
    <SettingsProvider>
      <SettingsAccessProvider>
        <Capture />
      </SettingsAccessProvider>
    </SettingsProvider>,
  );

  // Both reads are in flight together: the account preference request does not
  // wait for the legacy probe to answer 404 first.
  await waitFor(() => {
    expect(calls("GET", "/api/settings")).toHaveLength(1);
    expect(mocks.loadUiPreferences).toHaveBeenCalledTimes(1);
  });
  expect(settings?.settingsLoading).toBe(true);

  await act(async () => {
    releaseLegacy(answer(404, { detail: "Not Found" }));
  });
  await waitFor(() => expect(settings.settingsLoading).toBe(false));

  expect(settings.legacyAvailable).toBe(false);
  expect(settings.settingsError).toBeNull();
  // The already-started account read is reused; no second preference request.
  expect(mocks.loadUiPreferences).toHaveBeenCalledTimes(1);
});

it("a signed-in account's preferences are what the pickers start from", async () => {
  mocks.loadUiPreferences.mockResolvedValue({
    theme: otherTheme,
    color_mode: "dark",
    language: "vi",
    response_language: "ja",
    code_block_theme: "github",
    code_block_show_line_numbers: false,
    code_block_wrap_long_lines: true,
  });
  backend();
  await mount();

  expect(settings.legacyAvailable).toBe(false);
  expect(settings.theme).toBe(otherTheme);
  expect(settings.colorMode).toBe("dark");
  expect(settings.language).toBe("vi");
  expect(settings.responseLanguage).toBe("ja");
  // The account copy also becomes the local pre-paint cache.
  expect(getStoredTheme()).toBe(otherTheme);
  expect(localStorage.getItem("mytutoros-color-mode")).toBe("dark");
});

it("a preference saved to the account says Applied, not device-only", async () => {
  mocks.saveUiPreferences.mockResolvedValue("server");
  backend();
  await mount();

  await act(async () => settings.updateTheme(otherTheme));
  await act(async () => settings.applyCatalog());

  expect(settings.toast).toBe("Applied");
  expect(settings.theme).toBe(otherTheme);
});

it("Apply with no legacy service applies the preferences on this device and reports no error", async () => {
  backend();
  await mount();
  expect(settings.legacyAvailable).toBe(false);
  // The status snapshot belongs to the legacy service too: no request, no error.
  expect(calls("GET", "/api/system/status")).toHaveLength(0);
  expect(settings.settingsError).toBeNull();

  await act(async () => settings.updateTheme(otherTheme));
  await act(async () => settings.updateColorMode("dark"));
  expect(settings.draftState).toBe("unsaved");
  await act(async () => settings.applyCatalog());

  expect(settings.toast).toBe("Saved on this device");
  expect(settings.toast).not.toMatch(/Could not apply/);
  expect(settings.draftState).toBe("clean");
  expect(settings.theme).toBe(otherTheme);
  expect(getStoredTheme()).toBe(otherTheme);
  expect(localStorage.getItem("mytutoros-color-mode")).toBe("dark");
  // There is no draft store to park in or clear.
  expect(calls("PUT", "/api/settings/draft")).toHaveLength(0);
  expect(calls("DELETE", "/api/settings/draft")).toHaveLength(0);
});

it("a legacy service that is found missing only at save time (404) still applies locally", async () => {
  backend({ "GET /api/settings": answer(500) });
  await mount();
  expect(settings.legacyAvailable).toBe(true);

  await act(async () => settings.updateTheme(otherTheme));
  await act(async () => settings.applyCatalog());

  expect(settings.toast).toBe("Saved on this device");
  expect(settings.legacyAvailable).toBe(false);
  expect(getStoredTheme()).toBe(otherTheme);
});

it("a 500 from the UI settings endpoint is still an error and applies nothing", async () => {
  backend({ "PUT /api/settings/ui": answer(500, { detail: "boom" }) });
  await mount();

  await act(async () => settings.updateTheme(otherTheme));
  await act(async () => settings.applyCatalog());

  expect(settings.toast).toBe("Could not apply: ui: boom");
  expect(settings.draftState).toBe("unsaved");
  expect(getStoredTheme()).not.toBe(otherTheme);
});

it("a 500 from a present legacy service stays an error", async () => {
  backend({
    "GET /api/settings": answer(500),
    "PUT /api/settings/draft": answer(500),
  });
  await mount();

  await act(async () => settings.updateTheme(otherTheme));
  await act(async () => settings.applyCatalog());

  expect(settings.toast).toBe("Could not apply: 500 Server Error");
  expect(settings.legacyAvailable).toBe(true);
  expect(getStoredTheme()).not.toBe(otherTheme);
});

it("navigation hides the legacy-only pages when the service is absent and keeps the rebuilt rail", async () => {
  backend();
  await mount(<Pages />);
  const keys = (await screen.findByTestId("pages")).textContent!.split(",");

  for (const key of KEPT_KEYS) expect(keys).toContain(key);
  for (const key of LEGACY_ONLY_KEYS) expect(keys).not.toContain(key);
});

it("navigation stays the rebuilt rail when the legacy service exists", async () => {
  backend({
    "GET /api/settings": answer(200, { catalog: null, ui: {} }),
  });
  await mount(<Pages />);
  const keys = (await screen.findByTestId("pages")).textContent!.split(",");

  for (const key of KEPT_KEYS) expect(keys).toContain(key);
  // With the legacy service present the legacyOnly leaves are reachable again:
  // only the service's absence hides them. Keys that alias into the rebuilt
  // pages never appear as themselves either way.
  expect(keys).toContain("connections");
  for (const key of ["usage", "tools", "capabilities", "attachments", "video-learning"]) {
    expect(keys).not.toContain(key);
  }
});

it("a failing legacy service keeps the rail so the Retry banner still has somewhere to lead", async () => {
  backend({ "GET /api/settings": answer(500) });
  await mount(<Pages />);
  const keys = (await screen.findByTestId("pages")).textContent!.split(",");
  for (const key of KEPT_KEYS) expect(keys).toContain(key);
  // A 500 reads as a present-but-erroring service (legacyAvailable stays true),
  // so the legacy leaves stay reachable; the rebuilt rail itself is unchanged.
  expect(keys).toContain("connections");
});

it("the access rule is a pure function of the account and the legacy detection", () => {
  const admin = { enabled: false, authenticated: false };
  expect(settingsAccessFromAuthStatus(admin, true).hideLegacyOnly).toBe(false);
  expect(settingsAccessFromAuthStatus(admin, false).hideLegacyOnly).toBe(true);
  expect(settingsAccessFromAuthStatus(admin, null).hideLegacyOnly).toBe(true);
  expect(settingsAccessFromAuthStatus(null, false).hideLegacyOnly).toBe(true);
});
