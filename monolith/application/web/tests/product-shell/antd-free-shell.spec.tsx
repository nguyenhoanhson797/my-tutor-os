import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountMenu } from "@/features/app-shell/AccountMenu";
import { LanguageSwitcher } from "@/features/app-shell/LanguageMenu";
import { StudioShell } from "@/features/product-shell/StudioShell";
import type { AppLanguage } from "@/i18n/languages";

// The everyday shell must never pull antd's runtime. Any import of the real
// package from these call sites trips these factories immediately.
const realAntdLoads = vi.hoisted(() => [] as string[]);
vi.mock("antd", () => {
  realAntdLoads.push("antd");
  throw new Error("real antd must not load on everyday routes");
});
vi.mock("@ant-design/nextjs-registry", () => {
  realAntdLoads.push("@ant-design/nextjs-registry");
  throw new Error("antd registry must not load on everyday routes");
});

const notifications = vi.hoisted(() => ({
  count: 0,
  items: [] as unknown[],
  loading: false,
  busy: false,
  error: null as string | null,
}));
vi.mock("@/features/learner-home/notifications/TopBarNotifications", () => ({
  useNotifications: () => ({
    ...notifications,
    refresh: () => undefined,
    markAll: () => undefined,
  }),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/create/courses/c1/builder",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && "minutes" in options
        ? key.replace("{{minutes}}", String(options.minutes))
        : key,
    i18n: { language: "en" },
  }),
}));

afterEach(() => {
  cleanup();
  for (const style of document.querySelectorAll("style")) style.remove();
});

describe("everyday shell call sites without antd", () => {
  it("renders the account menu, language switcher and studio shell with no antd styles", () => {
    render(
      <>
        <AccountMenu name="Ada Learner" onSignOut={() => undefined} />
        <LanguageSwitcher label="Language" language="en" onLanguageChange={() => undefined} />
        <StudioShell
          courseId="c1"
          courseTitle="Linear algebra"
          activeTab="builder"
          emailVerified
        >
          <h1>Builder body</h1>
        </StudioShell>
      </>,
    );

    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Language" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More actions" })).toBeInTheDocument();
    expect(document.querySelectorAll("style")).toHaveLength(0);
    expect(realAntdLoads).toEqual([]);
  });

  it("exposes button/menu ARIA on the account trigger and moves focus with the keyboard", async () => {
    render(
      <AccountMenu
        name="Ada Learner"
        language="en"
        onSignOut={() => undefined}
        onLanguageChange={() => undefined}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Account" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).not.toHaveAttribute("aria-controls");

    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const menu = await screen.findByRole("menu");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", menu.id);

    const notificationsItem = within(menu).getByRole("menuitem", { name: /^Notifications/ });
    await waitFor(() => expect(document.activeElement).toBe(notificationsItem));

    fireEvent.keyDown(notificationsItem, { key: "ArrowDown" });
    const settingsItem = within(menu).getByRole("menuitem", { name: "Settings" });
    expect(document.activeElement).toBe(settingsItem);

    fireEvent.keyDown(settingsItem, { key: "End" });
    expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "Sign out" }));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Home" });
    expect(document.activeElement).toBe(notificationsItem);

    // Typeahead jumps to the next item starting with the pressed letter.
    fireEvent.keyDown(notificationsItem, { key: "s" });
    expect(document.activeElement).toBe(settingsItem);

    fireEvent.keyDown(settingsItem, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(realAntdLoads).toEqual([]);
  });

  it("opens and closes the language submenu with arrow keys and activates with Enter", async () => {
    const onLanguageChange = vi.fn();
    render(
      <>
        <output data-testid="language">en</output>
        <LanguageSwitcher label="Language" language="en" onLanguageChange={onLanguageChange} />
      </>,
    );

    const trigger = screen.getByRole("button", { name: "Language" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    const menu = await screen.findByRole("menu");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", menu.id);

    const english = within(menu).getByRole("menuitem", { name: "English" });
    expect(english.querySelector('[aria-current="true"]')).not.toBeNull();
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(7);

    const german = within(menu).getByRole("menuitem", { name: "Deutsch" });
    fireEvent.click(german);
    expect(onLanguageChange).toHaveBeenCalledWith("de");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).not.toBe(trigger);
  });

  it("navigates the account language submenu with ArrowRight, ArrowLeft and Enter", async () => {
    function Harness() {
      const [language, setLanguage] = useState<AppLanguage>("en");
      return (
        <>
          <output data-testid="language">{language}</output>
          <AccountMenu
            name="Ada Learner"
            language={language}
            onLanguageChange={setLanguage}
            onSignOut={() => undefined}
          />
        </>
      );
    }
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    const languageTrigger = await screen.findByRole("menuitem", { name: /^Language/ });
    expect(languageTrigger).toHaveAttribute("aria-haspopup", "menu");
    expect(languageTrigger).toHaveAttribute("aria-expanded", "false");

    languageTrigger.focus();
    fireEvent.keyDown(languageTrigger, { key: "ArrowRight" });
    expect(languageTrigger).toHaveAttribute("aria-expanded", "true");
    const english = await screen.findByRole("menuitem", { name: "English" });
    await waitFor(() => expect(document.activeElement).toBe(english));

    fireEvent.keyDown(english, { key: "ArrowDown" });
    const deutsch = screen.getByRole("menuitem", { name: "Deutsch" });
    expect(document.activeElement).toBe(deutsch);

    fireEvent.keyDown(deutsch, { key: "ArrowLeft" });
    expect(screen.queryByRole("menuitem", { name: "English" })).toBeNull();
    expect(document.activeElement).toBe(languageTrigger);

    // Reopen with ArrowRight and activate the highlighted row with Enter.
    fireEvent.keyDown(languageTrigger, { key: "ArrowRight" });
    const englishAgain = await screen.findByRole("menuitem", { name: "English" });
    await waitFor(() => expect(document.activeElement).toBe(englishAgain));
    fireEvent.keyDown(englishAgain, { key: "ArrowDown" });
    const deutschAgain = screen.getByRole("menuitem", { name: "Deutsch" });
    expect(document.activeElement).toBe(deutschAgain);
    fireEvent.keyDown(deutschAgain, { key: "Enter" });

    await waitFor(() => expect(screen.getByTestId("language")).toHaveTextContent("de"));
    // The mark moved after reopening the menu.
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    const languageTriggerAgain = await screen.findByRole("menuitem", { name: /^Language/ });
    fireEvent.click(languageTriggerAgain);
    const marked = await screen.findByRole("menuitem", { name: "Deutsch" });
    expect(marked.querySelector('[aria-current="true"]')).not.toBeNull();
    expect(
      screen.getByRole("menuitem", { name: "English" }).querySelector("[aria-current]"),
    ).toBeNull();
    expect(realAntdLoads).toEqual([]);
  });

  it("keeps the studio overflow menu keyboard-operable and focuses disabled rows as unavailable", async () => {
    const onOverflowAction = vi.fn(() => true);
    render(
      <StudioShell
        courseId="c1"
        courseTitle="Linear algebra"
        activeTab="builder"
        emailVerified
        overflowItems={[{ key: "toggle-outline", label: "Show block library" }]}
        onOverflowAction={onOverflowAction}
      >
        <h1>Builder body</h1>
      </StudioShell>,
    );

    const more = screen.getByRole("button", { name: "More actions" });
    expect(more).toHaveAttribute("aria-haspopup", "menu");
    expect(more).toHaveAttribute("aria-expanded", "false");

    fireEvent.keyDown(more, { key: "ArrowDown" });
    const menu = await screen.findByRole("menu");
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(more).toHaveAttribute("aria-controls", menu.id);

    const first = within(menu).getByRole("menuitem", { name: "Course details" });
    await waitFor(() => expect(document.activeElement).toBe(first));

    fireEvent.keyDown(first, { key: "c" });
    expect(document.activeElement).toBe(
      within(menu).getByRole("menuitem", { name: "Course settings" }),
    );

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "ArrowUp" });
    expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "Builder" }));

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more);

    // Space activates a focused row when the consumer does not claim the key.
    fireEvent.keyDown(more, { key: "ArrowDown" });
    await screen.findByRole("menu");
    const firstAgain = screen.getByRole("menuitem", { name: "Course details" });
    await waitFor(() => expect(document.activeElement).toBe(firstAgain));
    fireEvent.keyDown(firstAgain, { key: " " });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(realAntdLoads).toEqual([]);
  });

  it("honours PreventDefault from a consumer key handler on Space before activating", async () => {
    const { Dropdown } = await import("@/shared/ui/antd");
    const onSelect = vi.fn();
    render(
      <Dropdown
        trigger={["click"]}
        menu={{
          items: [{ key: "row", label: "Row" }],
          onClick: onSelect,
          onKeyDown: (event) => {
            if (event.key === " ") event.preventDefault();
          },
        }}
      >
        <button type="button">Open</button>
      </Dropdown>,
    );

    const trigger = screen.getByRole("button", { name: "Open" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const row = await screen.findByRole("menuitem", { name: "Row" });
    await waitFor(() => expect(document.activeElement).toBe(row));
    fireEvent.keyDown(row, { key: " " });
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(row, { key: "Tab" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(realAntdLoads).toEqual([]);
  });
});

beforeEach(() => {
  notifications.count = 0;
  notifications.items = [];
});
