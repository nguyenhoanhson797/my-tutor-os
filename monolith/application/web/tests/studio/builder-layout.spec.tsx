import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PANEL_PREFS,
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

describe("builder panel preferences", () => {
  const key = panelPrefsKey("user-1");

  it("keeps one key per learner, with an anonymous fallback", () => {
    expect(panelPrefsKey("user-1")).not.toBe(panelPrefsKey("user-2"));
    expect(panelPrefsKey(null)).toBe(panelPrefsKey(""));
  });

  it("reads the saved choice and falls back to defaults for anything it cannot use", () => {
    expect(readPanelPrefs(memoryStorage({ [key]: JSON.stringify({ outline: false, settings: true }) }), key)).toEqual({
      outline: false,
      settings: true,
    });
    expect(readPanelPrefs(memoryStorage(), key)).toEqual(DEFAULT_PANEL_PREFS);
    expect(readPanelPrefs(memoryStorage({ [key]: "not json" }), key)).toEqual(DEFAULT_PANEL_PREFS);
    expect(readPanelPrefs(memoryStorage({ [key]: "null" }), key)).toEqual(DEFAULT_PANEL_PREFS);
    expect(readPanelPrefs(memoryStorage({ [key]: JSON.stringify({ outline: "no" }) }), key)).toEqual(DEFAULT_PANEL_PREFS);
    expect(readPanelPrefs(null, key)).toEqual(DEFAULT_PANEL_PREFS);
    expect(readPanelPrefs(throwingStorage(), key)).toEqual(DEFAULT_PANEL_PREFS);
  });

  it("writes the choice and reports a failed write instead of throwing", () => {
    const storage = memoryStorage();
    expect(writePanelPrefs(storage, key, { outline: false, settings: false })).toBe(true);
    expect(readPanelPrefs(storage, key)).toEqual({ outline: false, settings: false });
    expect(writePanelPrefs(throwingStorage(), key, DEFAULT_PANEL_PREFS)).toBe(false);
    expect(writePanelPrefs(null, key, DEFAULT_PANEL_PREFS)).toBe(false);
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

describe("BuilderLayoutProvider", () => {
  it("starts with both panels open and no focus, then restores the saved panel state", () => {
    const storage = memoryStorage({ [panelPrefsKey("u-1")]: JSON.stringify({ outline: false, settings: true }) });
    vi.spyOn(window, "localStorage", "get").mockReturnValue(storage);
    renderLayout("u-1");
    expect(screen.getByTestId("focus")).toHaveTextContent("normal");
    expect(screen.getByTestId("outline")).toHaveTextContent("closed");
    expect(screen.getByTestId("settings")).toHaveTextContent("open");
  });

  it("remembers a toggled panel per learner and keeps focus out of storage", () => {
    const storage = memoryStorage();
    vi.spyOn(window, "localStorage", "get").mockReturnValue(storage);
    renderLayout("u-2");
    fireEvent.click(screen.getByRole("button", { name: "settings" }));
    expect(screen.getByTestId("settings")).toHaveTextContent("closed");
    expect(readPanelPrefs(storage, panelPrefsKey("u-2"))).toEqual({ outline: true, settings: false });
    fireEvent.click(screen.getByRole("button", { name: "focus" }));
    expect(storage.getItem(panelPrefsKey("u-2"))).not.toContain("focus");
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
