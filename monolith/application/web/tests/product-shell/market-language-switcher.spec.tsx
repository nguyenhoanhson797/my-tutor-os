import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AppShellProvider, useAppShell } from "@/context/AppShellContext";
import { LANGUAGE_STORAGE_KEY } from "@/context/app-shell-storage";
import { AppShell } from "@/features/app-shell/AppShell";
import { anonymousNav } from "@/features/app-shell/nav";
import { apiFetch } from "@/lib/api";

const state = vi.hoisted(() => ({ pathname: "/discover" }));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
  apiUrl: (path: string) => path,
}));

function LanguageProbe() {
  const { language } = useAppShell();
  return <output data-testid="language">{language}</output>;
}

// The language switcher is the subject here; the anonymous nav keeps the
// visitor surfaces (sign-in actions plus the switcher) exactly as the market
// shell used to render them.
function AnonymousShell() {
  const { language, setLanguage } = useAppShell();
  return (
    <AppShell
      userName=""
      nav={anonymousNav()}
      language={language}
      onLanguageChange={setLanguage}
      onSignOut={() => undefined}
    >
      <h1>Discover</h1>
    </AppShell>
  );
}

async function renderMarket() {
  await act(async () => {
    render(<AppShellProvider><LanguageProbe /><AnonymousShell /></AppShellProvider>);
  });
}

beforeEach(() => {
  localStorage.clear();
  state.pathname = "/discover";
  vi.mocked(apiFetch).mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("shows the language switcher to an anonymous visitor", async () => {
  await renderMarket();
  expect(screen.getByRole("button", { name: "Language" })).toBeInTheDocument();
});

it("choosing a language updates the context and the browser storage with zero network calls", async () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  await renderMarket();
  await waitFor(() => expect(screen.getByTestId("language")).toHaveTextContent("en"));

  fireEvent.click(screen.getByRole("button", { name: "Language" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Deutsch" }));

  await waitFor(() => expect(screen.getByTestId("language")).toHaveTextContent("de"));
  expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe("de");
  expect(apiFetch).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
});

it("marks the selected language with aria-current in the switcher", async () => {
  await renderMarket();
  fireEvent.click(screen.getByRole("button", { name: "Language" }));
  const english = await screen.findByRole("menuitem", { name: "English" });
  expect(english.querySelector('[aria-current="true"]')).not.toBeNull();

  fireEvent.click(screen.getByRole("menuitem", { name: "Tiếng Việt" }));
  await waitFor(() => expect(screen.getByTestId("language")).toHaveTextContent("vi"));

  fireEvent.click(screen.getByRole("button", { name: "Language" }));
  const vietnamese = await screen.findByRole("menuitem", { name: "Tiếng Việt" });
  expect(vietnamese.querySelector('[aria-current="true"]')).not.toBeNull();
  expect(within(document.body).getAllByRole("menuitem").filter(
    (item) => item.querySelector("[aria-current]") !== null,
  )).toHaveLength(1);
});
