import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AppShellProvider, useAppShell } from "@/context/AppShellContext";
import {
  LANGUAGE_STORAGE_KEY,
  RESPONSE_LANGUAGE_STORAGE_KEY,
} from "@/context/app-shell-storage";
import { apiFetch } from "@/lib/api";

// The product shell makes no upstream calls (docs/implementation/UPSTREAM_CALLS.md).
// It reads only the browser's own language choice, so a new browser keeps the
// default and nothing is fetched from /api/settings/ui.
vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  apiUrl: (path: string) => path,
}));

function LanguageProbe() {
  const { language, languageReady } = useAppShell();
  return <output data-testid="language" data-ready={languageReady}>{language}</output>;
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(apiFetch).mockReset();
});

afterEach(() => cleanup());

it("keeps the default language on a new browser without any upstream request", async () => {
  render(<AppShellProvider><LanguageProbe /></AppShellProvider>);

  await waitFor(() => {
    expect(screen.getByTestId("language")).toHaveTextContent("en");
    expect(screen.getByTestId("language")).toHaveAttribute("data-ready", "true");
  });
  expect(apiFetch).not.toHaveBeenCalled();
  expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBeNull();
  expect(localStorage.getItem(RESPONSE_LANGUAGE_STORAGE_KEY)).toBeNull();
});

it("reads the browser's own interface language without any upstream request", async () => {
  localStorage.setItem(LANGUAGE_STORAGE_KEY, "fr");
  render(<AppShellProvider><LanguageProbe /></AppShellProvider>);

  await waitFor(() => {
    expect(screen.getByTestId("language")).toHaveTextContent("fr");
    expect(screen.getByTestId("language")).toHaveAttribute("data-ready", "true");
  });
  expect(apiFetch).not.toHaveBeenCalled();
  expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe("fr");
});
