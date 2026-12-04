import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultPanelPrefs,
  panelPrefsKey,
  readPanelPrefs,
  writePanelPrefs,
} from "@/features/studio/layout/builderLayoutPrefs";
import { BuilderLayoutProvider, useBuilderLayout } from "@/features/studio/layout/BuilderLayout";
import { matchesShortcut, SHORTCUTS } from "@/shared/ui/shortcuts";

function memoryStorage(seed: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(seed));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, String(value));
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  } as Storage;
}

function throwingStorage(): Storage {
  const fail = () => {
    throw new DOMException("blocked", "SecurityError");
  };
  return { getItem: fail, setItem: fail, removeItem: fail, clear: fail, key: fail, length: 0 } as unknown as Storage;
}

/** A window whose media queries all match (desktop) or none match (narrow). */
function stubViewport(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
}

describe("builder panel preferences", () => {
  const key = panelPrefsKey("user-1");

  it("keeps one key per learner, with an anonymous fallback", () => {
    expect(panelPrefsKey("user-1")).not.toBe(panelPrefsKey("user-2"));
    expect(panelPrefsKey(null)).toBe(panelPrefsKey(""));
  });

  it("defaults the left panel from 1024px and the right one from 1440px", () => {
    expect(defaultPanelPrefs({ wide: true, xl: false })).toEqual({ outline: true, settings: false });
    expect(defaultPanelPrefs({ wide: true, xl: true })).toEqual({ outline: true, settings: true });
    expect(defaultPanelPrefs({ wide: false, xl: false })).toEqual({ outline: false, settings: false });
  });

  it("reads the saved choice and returns null for anything it cannot use", () => {
    expect(readPanelPrefs(memoryStorage({ [key]: JSON.stringify({ outline: false, settings: true }) }), key)).toEqual({
      outline: false,
      settings: true,
    });
    expect(readPanelPrefs(memoryStorage(), key)).toBeNull();
    expect(readPanelPrefs(memoryStorage({ [key]: "not json" }), key)).toBeNull();
    expect(readPanelPrefs(memoryStorage({ [key]: "null" }), key)).toBeNull();
    expect(readPanelPrefs(memoryStorage({ [key]: JSON.stringify({ outline: "no" }) }), key)).toEqual({});
    expect(readPanelPrefs(null, key)).toBeNull();
    expect(readPanelPrefs(throwingStorage(), key)).toBeNull();
  });

  it("writes the choice and reports a failed write instead of throwing", () => {
    const storage = memoryStorage();
    expect(writePanelPrefs(storage, key, { outline: false, settings: false })).toBe(true);
    expect(readPanelPrefs(storage, key)).toEqual({ outline: false, settings: false });
    expect(writePanelPrefs(throwingStorage(), key, { outline: true, settings: true })).toBe(false);
    expect(writePanelPrefs(null, key, { outline: true, settings: true })).toBe(false);
  });
});

describe("builder focus shortcut", () => {
  it("is Ctrl+. off macOS and ⌘+. on it, with exact modifiers", () => {
    const ctrlPeriod = new KeyboardEvent("keydown", { key: ".", code: "Period", ctrlKey: true });
    expect(matchesShortcut(ctrlPeriod, SHORTCUTS.builderFocus, false)).toBe(true);
    expect(matchesShortcut(ctrlPeriod, SHORTCUTS.builderFocus, true)).toBe(false);
    const plainPeriod = new KeyboardEvent("keydown", { key: ".", code: "Period" });
    expect(matchesShortcut(plainPeriod, SHORTCUTS.builderFocus, false)).toBe(false);
  });
});

function Probe() {
  const layout = useBuilderLayout();
  return (
    <div>
      <span data-testid="outline">{layout.outlineOpen ? "open" : "closed"}</span>
      <span data-testid="settings">{layout.settingsOpen ? "open" : "closed"}</span>
      <span data-testid="focus">{layout.focus ? "focus" : "normal"}</span>
      <button type="button" onClick={layout.toggleOutline}>outline</button>
      <button type="button" onClick={layout.toggleSettings}>settings</button>
      <button type="button" onClick={layout.openSettings}>open settings</button>
      <button type="button" onClick={layout.toggleFocus}>focus</button>
    </div>
  );
}

function renderLayout(userId: string | null, active = true) {
  return render(
    <BuilderLayoutProvider userId={userId} active={active}>
      <Probe />
    </BuilderLayoutProvider>,
  );
}

describe("BuilderLayoutProvider on a desktop-width window", () => {
  beforeEach(() => stubViewport(true));
  afterEach(() => {
    Reflect.deleteProperty(window, "matchMedia");
  });

  it("restores the saved panel state after mount", () => {
    const storage = memoryStorage({ [panelPrefsKey("u-1")]: JSON.stringify({ outline: false, settings: true }) });
    const spy = vi.spyOn(window, "localStorage", "get").mockReturnValue(storage);
    try {
      renderLayout("u-1");
      expect(screen.getByTestId("focus")).toHaveTextContent("normal");
      expect(screen.getByTestId("outline")).toHaveTextContent("closed");
      expect(screen.getByTestId("settings")).toHaveTextContent("open");
    } finally {
      spy.mockRestore();
    }
  });

  it("remembers a toggled panel per learner and keeps focus out of storage", () => {
    const storage = memoryStorage();
    const spy = vi.spyOn(window, "localStorage", "get").mockReturnValue(storage);
    try {
      renderLayout("u-2");
      fireEvent.click(screen.getByRole("button", { name: "settings" }));
      expect(screen.getByTestId("settings")).toHaveTextContent("closed");
      expect(readPanelPrefs(storage, panelPrefsKey("u-2"))).toEqual({ outline: true, settings: false });
      fireEvent.click(screen.getByRole("button", { name: "focus" }));
      expect(storage.getItem(panelPrefsKey("u-2"))).not.toContain("focus");
    } finally {
      spy.mockRestore();
    }
  });

  it("still toggles when the browser blocks storage", () => {
    const spy = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    try {
      renderLayout("u-3");
      fireEvent.click(screen.getByRole("button", { name: "outline" }));
      expect(screen.getByTestId("outline")).toHaveTextContent("closed");
    } finally {
      spy.mockRestore();
    }
  });

  it("opens a closed panel without closing an open one, for a link that targets it", () => {
    const storage = memoryStorage({
      [panelPrefsKey("u-open")]: JSON.stringify({ outline: true, settings: true }),
      [panelPrefsKey("u-closed")]: JSON.stringify({ outline: true, settings: false }),
    });
    const spy = vi.spyOn(window, "localStorage", "get").mockReturnValue(storage);
    try {
      const { unmount } = renderLayout("u-open");
      fireEvent.click(screen.getByRole("button", { name: "open settings" }));
      expect(screen.getByTestId("settings")).toHaveTextContent("open");
      unmount();

      renderLayout("u-closed");
      fireEvent.click(screen.getByRole("button", { name: "open settings" }));
      expect(screen.getByTestId("settings")).toHaveTextContent("open");
      expect(readPanelPrefs(storage, panelPrefsKey("u-closed"))).toEqual({
        outline: true,
        settings: true,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("toggles focus with Ctrl+. and leaves it with Escape", () => {
    renderLayout("u-4");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", code: "Period", ctrlKey: true }));
    });
    expect(screen.getByTestId("focus")).toHaveTextContent("focus");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape" }));
    });
    expect(screen.getByTestId("focus")).toHaveTextContent("normal");
  });

  it("ignores the shortcuts while the builder is not on screen", () => {
    renderLayout("u-5", false);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", code: "Period", ctrlKey: true }));
    });
    expect(screen.getByTestId("focus")).toHaveTextContent("normal");
  });

  it("does not let Escape leave focus while a popup has focus", () => {
    renderLayout("u-6");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", code: "Period", ctrlKey: true }));
    });
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    const item = document.createElement("button");
    menu.appendChild(item);
    document.body.appendChild(menu);
    item.focus();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape" }));
    });
    expect(screen.getByTestId("focus")).toHaveTextContent("focus");
    menu.remove();
  });
});

describe("BuilderLayoutProvider on a narrow window", () => {
  beforeEach(() => stubViewport(false));
  afterEach(() => {
    Reflect.deleteProperty(window, "matchMedia");
  });

  it("starts with both panels closed and opens one drawer at a time, without storing it", () => {
    const storage = memoryStorage();
    const spy = vi.spyOn(window, "localStorage", "get").mockReturnValue(storage);
    try {
      renderLayout("u-7");
      expect(screen.getByTestId("outline")).toHaveTextContent("closed");
      expect(screen.getByTestId("settings")).toHaveTextContent("closed");
      fireEvent.click(screen.getByRole("button", { name: "outline" }));
      expect(screen.getByTestId("outline")).toHaveTextContent("open");
      fireEvent.click(screen.getByRole("button", { name: "settings" }));
      expect(screen.getByTestId("outline")).toHaveTextContent("closed");
      expect(screen.getByTestId("settings")).toHaveTextContent("open");
      expect(storage.getItem(panelPrefsKey("u-7"))).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it("closes an open drawer with Escape", () => {
    renderLayout("u-8");
    fireEvent.click(screen.getByRole("button", { name: "outline" }));
    expect(screen.getByTestId("outline")).toHaveTextContent("open");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape" }));
    });
    expect(screen.getByTestId("outline")).toHaveTextContent("closed");
  });
});
