import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveMode } from "@/shared/design/theme";
import { ANTD_THEMES } from "@/shared/design/generated/antd-themes";
import { ThemeProvider, useTheme } from "@/shared/design";
import {
  applyRuntimeThemeStyles,
  getAntdTokens,
  isKnownThemeId,
  registerTheme,
  themeHasDark,
} from "@/shared/design/runtime";

const STYLE_SELECTOR = "style#mt-runtime-theme";

function runtimeTheme(id: string, overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    id,
    label: `Runtime ${id}`,
    description: "Test theme",
    extends: "pop",
    roles: { brand: "#f5b3dc" },
    ...overrides,
  };
}

// A controllable prefers-color-scheme query that records its change listeners.
// `legacy` models Safari before 14, which has only addListener/removeListener.
function mockSystemScheme(initialDark: boolean, { legacy = false } = {}) {
  let dark = initialDark;
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const subscribe = (listener: (event: { matches: boolean }) => void) => {
    listeners.add(listener);
  };
  const unsubscribe = (listener: (event: { matches: boolean }) => void) => {
    listeners.delete(listener);
  };
  const query = {
    get matches() {
      return dark;
    },
    media: "(prefers-color-scheme: dark)",
    ...(legacy
      ? { addListener: subscribe, removeListener: unsubscribe }
      : {
          addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) =>
            subscribe(listener),
          removeEventListener: (_type: string, listener: (event: { matches: boolean }) => void) =>
            unsubscribe(listener),
        }),
  };
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn(() => query),
  });
  return {
    setDark(next: boolean) {
      dark = next;
      listeners.forEach((listener) => listener({ matches: next }));
    },
    listenerCount: () => listeners.size,
  };
}

function Probe() {
  const { colorMode, resolvedMode } = useTheme();
  return <p data-testid="probe">{`${colorMode}:${resolvedMode}`}</p>;
}

afterEach(() => {
  document.getElementById("mt-runtime-theme")?.remove();
  delete document.documentElement.dataset.mode;
  delete document.documentElement.dataset.theme;
});

describe("runtime theme registry", () => {
  it("registers a valid extends theme and writes one scoped style element", () => {
    const result = registerTheme(runtimeTheme("runtime-a"));
    expect(result).toEqual({ ok: true, id: "runtime-a" });
    expect(isKnownThemeId("runtime-a")).toBe(true);

    applyRuntimeThemeStyles("runtime-a");
    const styles = document.querySelectorAll(STYLE_SELECTOR);
    expect(styles).toHaveLength(1);
    expect(styles[0].textContent).toContain('[data-theme="runtime-a"]');
  });

  it("replaces the style element when a second runtime theme is applied", () => {
    registerTheme(runtimeTheme("runtime-a"));
    registerTheme(runtimeTheme("runtime-b", { roles: { brand: "#c9e7ff" } }));

    applyRuntimeThemeStyles("runtime-a");
    applyRuntimeThemeStyles("runtime-b");

    const styles = document.querySelectorAll(STYLE_SELECTOR);
    expect(styles).toHaveLength(1);
    expect(styles[0].textContent).toContain('[data-theme="runtime-b"]');
    expect(styles[0].textContent).not.toContain('[data-theme="runtime-a"]');
  });

  it("rejects invalid theme JSON before anything reaches the DOM", () => {
    const before = document.documentElement.dataset.theme;
    const result = registerTheme(runtimeTheme("runtime-bad", { roles: { brand: "url(x)" } }));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.length).toBeGreaterThan(0);
    expect(isKnownThemeId("runtime-bad")).toBe(false);
    expect(document.querySelectorAll(STYLE_SELECTOR)).toHaveLength(0);
    expect(document.documentElement.dataset.theme).toBe(before);
  });

  it("rejects an id that collides with a built-in theme", () => {
    const result = registerTheme(runtimeTheme("pop"));
    expect(result.ok).toBe(false);
  });

  it("removes a stray runtime style when a built-in is applied, even from a fresh module instance", async () => {
    // A second module instance (HMR or a re-import) has no memory of the style
    // the first one installed, so removal must go by id, not by module state.
    vi.resetModules();
    const fresh = await import("@/shared/design/runtime");
    const stray = document.createElement("style");
    stray.id = "mt-runtime-theme";
    stray.textContent = ':root[data-theme="stray"] { --primary: #000000; }';
    document.head.appendChild(stray);

    fresh.applyRuntimeThemeStyles("mytutor");

    expect(document.querySelectorAll(STYLE_SELECTOR)).toHaveLength(0);
  });

  it("treats a light-only runtime theme as light even in dark mode", () => {
    registerTheme(runtimeTheme("runtime-light", { dark: null }));

    expect(themeHasDark("runtime-light")).toBe(false);
    expect(resolveMode("dark", "runtime-light", false)).toBe("light");
    expect(resolveMode("system", "runtime-light", true)).toBe("light");
  });

  it("serves built-in dark antd tokens and falls back to light for a light-only runtime theme", () => {
    registerTheme(runtimeTheme("runtime-light", { dark: null }));

    expect(getAntdTokens("pop", "dark")).toBe(ANTD_THEMES.pop.dark);
    expect(getAntdTokens("runtime-light", "dark")).toEqual(getAntdTokens("runtime-light", "light"));
    expect(getAntdTokens("no-such-theme", "light")).toBeNull();
  });
});

describe("ThemeProvider mode", () => {
  it("follows the OS scheme in system mode without remounting", () => {
    localStorage.setItem("mytutoros-color-mode", "system");
    const system = mockSystemScheme(false);

    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    const probe = screen.getByTestId("probe");
    expect(probe.textContent).toBe("system:light");
    expect(document.documentElement.dataset.mode).toBe("light");

    act(() => system.setDark(true));

    expect(screen.getByTestId("probe").textContent).toBe("system:dark");
    expect(document.documentElement.dataset.mode).toBe("dark");
    expect(screen.getByTestId("probe")).toBe(probe);
  });

  it("keeps one OS listener across re-renders and removes it on unmount", () => {
    localStorage.setItem("mytutoros-color-mode", "system");
    const system = mockSystemScheme(false);

    const { rerender, unmount } = render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(system.listenerCount()).toBe(1);

    rerender(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(system.listenerCount()).toBe(1);

    unmount();
    expect(system.listenerCount()).toBe(0);
  });
});

describe("ThemeProvider on a browser with only the deprecated media query listener API", () => {
  it("follows the OS scheme in system mode, flips on change, and removes the listener on unmount", () => {
    localStorage.setItem("mytutoros-color-mode", "system");
    const system = mockSystemScheme(false, { legacy: true });

    const { unmount } = render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId("probe").textContent).toBe("system:light");
    expect(system.listenerCount()).toBe(1);

    act(() => system.setDark(true));

    expect(screen.getByTestId("probe").textContent).toBe("system:dark");
    expect(document.documentElement.dataset.mode).toBe("dark");

    unmount();
    expect(system.listenerCount()).toBe(0);
  });
});
