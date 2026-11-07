import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AppShellProvider, useAppShell } from "@/context/AppShellContext";
import { LANGUAGE_STORAGE_KEY } from "@/context/app-shell-storage";
import { AvatarMenu } from "@/features/app-shell/AvatarMenu";
import { LANGUAGE_NATIVE_NAMES } from "@/i18n/languages";
import { apiFetch } from "@/lib/api";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  apiUrl: (path: string) => path,
}));

// The product shell wires the avatar menu to the app-shell language setter, as ProductAppShell does.
function SwitcherHarness() {
  const { language, setLanguage } = useAppShell();
  return (
    <>
      <output data-testid="language">{language}</output>
      <AvatarMenu
        name="Ada Learner"
        onSignOut={() => {}}
        language={language}
        onLanguageChange={setLanguage}
      />
    </>
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(apiFetch).mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("lists each language in its own name, in switcher order", async () => {
  render(<AppShellProvider><SwitcherHarness /></AppShellProvider>);

  fireEvent.click(screen.getByRole("button", { name: "Ada Learner" }));

  const names = await screen.findAllByRole("menuitem");
  const labels = names.map((item) => item.textContent ?? "");
  expect(labels.filter((label) => Object.values(LANGUAGE_NATIVE_NAMES).includes(label))).toEqual([
    "English",
    "Deutsch",
    "Français",
    "Polski",
    "Українська",
    "中文",
    "Tiếng Việt",
  ]);
});

it("marks the current language as selected and moves the mark when the language changes", async () => {
  render(<AppShellProvider><SwitcherHarness /></AppShellProvider>);
  await waitFor(() => expect(screen.getByTestId("language")).toHaveTextContent("en"));

  fireEvent.click(screen.getByRole("button", { name: "Ada Learner" }));
  const english = await screen.findByRole("menuitem", { name: "English" });
  expect(english.querySelector('[aria-current="true"]')).not.toBeNull();
  expect(document.querySelectorAll('[aria-current="true"]')).toHaveLength(1);

  fireEvent.click(screen.getByRole("menuitem", { name: "Deutsch" }));
  await waitFor(() => expect(screen.getByTestId("language")).toHaveTextContent("de"));

  fireEvent.click(screen.getByRole("button", { name: "Ada Learner" }));
  const german = await screen.findByRole("menuitem", { name: "Deutsch" });
  expect(german.querySelector('[aria-current="true"]')).not.toBeNull();
  expect(document.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
  expect(screen.getByRole("menuitem", { name: "English" }).querySelector("[aria-current]")).toBeNull();
});

it("choosing Tiếng Việt updates the UI language and stores it in the browser only", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  render(<AppShellProvider><SwitcherHarness /></AppShellProvider>);
  await waitFor(() => expect(screen.getByTestId("language")).toHaveTextContent("en"));

  fireEvent.click(screen.getByRole("button", { name: "Ada Learner" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Tiếng Việt" }));

  await waitFor(() => expect(screen.getByTestId("language")).toHaveTextContent("vi"));
  expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe("vi");
  expect(apiFetch).not.toHaveBeenCalled();
  const settingsCalls = fetchSpy.mock.calls.filter(([url]) => String(url).includes("/api/settings"));
  expect(settingsCalls).toHaveLength(0);
});
