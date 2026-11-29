import React, { useEffect } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import GeneralSettingsPage from "@/features/settings/sections/GeneralSettingsPage";
import { UiSettingsProvider } from "@/features/settings/store";
import {
  SettingsProvider,
  defaultCatalog,
  useSettings,
  type SettingsContextValue,
} from "@/features/settings/store/SettingsStore";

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
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      Object.entries(values ?? {}).reduce(
        (text, [name, value]) => text.split("{{" + name + "}}").join(String(value)),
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
vi.mock("@/features/runtime-status", () => ({
  RuntimeHealthCard: () => null,
  TurnCoordinationSettings: () => null,
  useRuntimeStatus: () => ({ data: null, refresh: vi.fn() }),
}));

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

const networkPayload = {
  settings: {
    backend_port: 3782,
    frontend_port: 3783,
    public_api_base: "",
    cors_origins: [],
  },
  effective: {
    backend_url: "http://127.0.0.1:3782",
    frontend_url: "http://127.0.0.1:3783",
    browser_api_base: "http://127.0.0.1:3782",
    api_base_source: "default",
    cors_mode: "permissive",
    cors_origins: [],
    allow_remote_http_origins: false,
  },
  auth: {
    enabled: false,
    cookie_secure: false,
    cookie_samesite: "lax",
    cross_site_cookie_ready: true,
  },
  restart_required: false,
};

beforeEach(() => {
  localStorage.clear();
  mocks.fetch.mockReset();
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/settings") return reply({ catalog: defaultCatalog(), ui: {} });
    if (url === "/api/settings/draft" && (init?.method ?? "GET") === "GET")
      return reply({ draft: null });
    if (url === "/api/settings/chat-starters")
      return reply({ settings: { trace_count: 5 }, bounds: { trace_count: [3, 100] } });
    if (url === "/api/settings/network") return reply(networkPayload);
    return reply({});
  });
});

async function mount() {
  render(
    <SettingsProvider>
      <UiSettingsProvider>
        <Capture />
        <GeneralSettingsPage />
      </UiSettingsProvider>
    </SettingsProvider>,
  );
  await waitFor(() => expect(settings.settingsLoading).toBe(false));
}

function calls(url: string) {
  return mocks.fetch.mock.calls.filter(([target]) => target === url);
}

const advanced = () => screen.getByRole("button", { name: /^Advanced/ });

it("keeps language and appearance visible and the Advanced layer collapsed", async () => {
  await mount();

  expect(screen.getByRole("heading", { name: "Language" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Appearance" })).toBeVisible();
  expect(screen.getByLabelText("Interface language")).toBeInTheDocument();
  expect(screen.getByLabelText("Model output language")).toBeInTheDocument();
  // One click away, not on screen: the plan's Essentials stay above the fold.
  expect(advanced()).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("heading", { name: "Code blocks" })).toBeNull();
});

it("does not load the legacy sections until Advanced is opened", async () => {
  await mount();
  expect(calls("/api/settings/chat-starters")).toHaveLength(0);
  expect(calls("/api/settings/network")).toHaveLength(0);

  fireEvent.click(advanced());

  await screen.findByRole("heading", { name: "Code blocks" });
  await waitFor(() => expect(calls("/api/settings/network")).toHaveLength(1));
  // The starters effect re-runs once its extension registers, so count "loaded"
  // rather than an exact request count.
  expect(calls("/api/settings/chat-starters").length).toBeGreaterThan(0);
  expect(advanced()).toHaveAttribute("aria-expanded", "true");
});

it("remembers the Advanced state per page across remounts", async () => {
  const first = render(
    <SettingsProvider>
      <UiSettingsProvider>
        <Capture />
        <GeneralSettingsPage />
      </UiSettingsProvider>
    </SettingsProvider>,
  );
  await waitFor(() => expect(settings.settingsLoading).toBe(false));

  fireEvent.click(advanced());
  expect(localStorage.getItem("mytutoros:settings-advanced-open:general")).toBe("1");
  first.unmount();

  render(
    <SettingsProvider>
      <UiSettingsProvider>
        <GeneralSettingsPage />
      </UiSettingsProvider>
    </SettingsProvider>,
  );

  await waitFor(() => expect(advanced()).toHaveAttribute("aria-expanded", "true"));
});

it("hides the legacy sections when the legacy service is absent", async () => {
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/settings/draft" && (init?.method ?? "GET") === "GET")
      return reply({ draft: null });
    return { ...reply({ detail: "Not Found" }), ok: false, status: 404 };
  });
  await mount();
  await waitFor(() => expect(settings.legacyAvailable).toBe(false));

  fireEvent.click(advanced());
  await screen.findByRole("heading", { name: "Code blocks" });
  expect(screen.queryByRole("heading", { name: "Runtime ports" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Starting points" })).toBeNull();
  expect(calls("/api/settings/network")).toHaveLength(0);
});
