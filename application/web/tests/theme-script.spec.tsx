import { afterEach, describe, expect, it } from "vitest";
import ThemeScript from "@/components/ThemeScript";
import { getSystemTheme, isProductMode } from "@/lib/theme";

const FLAG = "NEXT_PUBLIC_PRODUCT_ONLY";
const THEME_KEY = "mytutoros-theme";

type ScriptElement = {
  props: { dangerouslySetInnerHTML: { __html: string } };
};

function scriptText(): string {
  const element = ThemeScript() as unknown as ScriptElement;
  return element.props.dangerouslySetInnerHTML.__html;
}

// Runs the inline pre-hydration script in jsdom against a fresh document.
function runInlineScript(options: { stored?: string; prefersDark?: boolean }) {
  localStorage.clear();
  if (options.stored !== undefined) localStorage.setItem(THEME_KEY, options.stored);
  document.documentElement.className = "";
  document.documentElement.removeAttribute("data-ui-layout");
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes("dark") ? Boolean(options.prefersDark) : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
  // The script is the app's own inline snippet from ThemeScript.tsx.
  new Function(scriptText())();
  return {
    classes: [...document.documentElement.classList],
    stored: localStorage.getItem(THEME_KEY),
    uiLayout: document.documentElement.getAttribute("data-ui-layout"),
  };
}

function withProductFlag(value: string | undefined, run: () => void): void {
  const previous = process.env[FLAG];
  if (value === undefined) delete process.env[FLAG];
  else process.env[FLAG] = value;
  try {
    run();
  } finally {
    if (previous === undefined) delete process.env[FLAG];
    else process.env[FLAG] = previous;
  }
}

afterEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
});

// The product is light-only (spec C4): every path applies the shared theme class and
// rewrites stale stored preferences, whatever the system or flag says. The default
// theme is pop; a stored mytutor preference is kept as MyTutorOS.
describe("ThemeScript single product theme", () => {
  it("applies pop with no stored preference", () => {
    withProductFlag("1", () => {
      const result = runInlineScript({});
      expect(result.classes).toEqual(["theme-mytutor"]);
      expect(result.stored).toBe("pop");
    });
  });

  it("applies pop on a dark-system preference", () => {
    withProductFlag("1", () => {
      const result = runInlineScript({ prefersDark: true });
      expect(result.classes).toEqual(["theme-mytutor"]);
      expect(result.stored).toBe("pop");
    });
  });

  it("rewrites a stored legacy snow preference to pop", () => {
    withProductFlag("1", () => {
      const result = runInlineScript({ stored: "snow" });
      expect(result.classes).toEqual(["theme-mytutor"]);
      expect(result.stored).toBe("pop");
    });
  });

  it("keeps a stored mytutor preference as MyTutorOS", () => {
    withProductFlag("1", () => {
      const result = runInlineScript({ stored: "mytutor" });
      expect(result.classes).toEqual(["theme-mytutor"]);
      expect(result.stored).toBe("mytutor");
    });
  });

  it("applies pop outside product mode too (single-theme app)", () => {
    withProductFlag(undefined, () => {
      const result = runInlineScript({ prefersDark: true, stored: "dark" });
      expect(result.classes).toEqual(["theme-mytutor"]);
      expect(result.stored).toBe("pop");
    });
  });

  it("clears the retired data-ui-layout attribute", () => {
    withProductFlag("1", () => {
      document.documentElement.setAttribute("data-ui-layout", "modern");
      const result = runInlineScript({});
      expect(result.uiLayout).toBeNull();
    });
  });

  it("agrees with getSystemTheme() in every mode", () => {
    withProductFlag("1", () => {
      expect(isProductMode()).toBe(true);
      expect(getSystemTheme()).toBe("pop");
      expect(runInlineScript({}).stored).toBe(getSystemTheme());
    });
    withProductFlag(undefined, () => {
      expect(isProductMode()).toBe(false);
      expect(getSystemTheme()).toBe("pop");
      expect(runInlineScript({ stored: "glass" }).stored).toBe(getSystemTheme());
    });
  });
});
