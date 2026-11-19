import { afterEach, describe, expect, it } from "vitest";
import ThemeScript from "@/shared/app/ThemeScript";
import {
  getSystemTheme,
  isProductMode,
  normalizeTheme,
  resolveMode,
  THEME_IDS,
  type ColorMode,
} from "@/shared/design/theme";

const FLAG = "NEXT_PUBLIC_PRODUCT_ONLY";
const THEME_KEY = "mytutoros-theme";
const MODE_KEY = "mytutoros-color-mode";

type ScriptElement = {
  props: { dangerouslySetInnerHTML: { __html: string } };
};

function scriptText(): string {
  const element = ThemeScript() as unknown as ScriptElement;
  return element.props.dangerouslySetInnerHTML.__html;
}

// Runs the app's own inline pre-hydration snippet against the jsdom document.
function runInlineScript(options: {
  theme?: string;
  mode?: string;
  prefersDark?: boolean;
  uiLayout?: string;
}) {
  localStorage.clear();
  if (options.theme !== undefined) localStorage.setItem(THEME_KEY, options.theme);
  if (options.mode !== undefined) localStorage.setItem(MODE_KEY, options.mode);
  const root = document.documentElement;
  root.className = "";
  root.removeAttribute("data-ui-layout");
  root.removeAttribute("data-theme");
  root.removeAttribute("data-mode");
  root.style.colorScheme = "";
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
  // Set after the harness reset and before the script runs, so the attribute
  // is present only if the script itself leaves it alone.
  if (options.uiLayout !== undefined) root.setAttribute("data-ui-layout", options.uiLayout);
  new Function(scriptText())();
  return {
    classes: [...root.classList],
    stored: localStorage.getItem(THEME_KEY),
    theme: root.getAttribute("data-theme"),
    mode: root.getAttribute("data-mode"),
    uiLayout: root.getAttribute("data-ui-layout"),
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

describe("ThemeScript first paint: theme", () => {
  it("applies pop with no stored preference and persists it", () => {
    const result = runInlineScript({});
    expect(result.theme).toBe("pop");
    expect(result.stored).toBe("pop");
    expect(result.classes).toEqual(["theme-mytutor"]);
  });

  it("keeps a stored mytutor preference as MyTutorOS", () => {
    const result = runInlineScript({ theme: "mytutor" });
    expect(result.theme).toBe("mytutor");
    expect(result.stored).toBe("mytutor");
  });

  it("rewrites a stored legacy snow preference to pop", () => {
    const result = runInlineScript({ theme: "snow" });
    expect(result.theme).toBe("pop");
    expect(result.stored).toBe("pop");
  });

  it("maps a stored legacy dark theme value to pop, not to a dark mode", () => {
    const result = runInlineScript({ theme: "dark" });
    expect(result.theme).toBe("pop");
    expect(result.stored).toBe("pop");
  });

  it("clears the retired data-ui-layout attribute", () => {
    expect(runInlineScript({ uiLayout: "modern" }).uiLayout).toBeNull();
  });
});

describe("ThemeScript first paint: mode", () => {
  it("paints light for a fresh visitor", () => {
    const result = runInlineScript({});
    expect(result.mode).toBe("light");
  });

  it("paints dark for a stored dark mode on MyTutorOS", () => {
    const result = runInlineScript({ theme: "mytutor", mode: "dark" });
    expect(result.theme).toBe("mytutor");
    expect(result.mode).toBe("dark");
  });

  it("paints dark for system mode when the OS prefers dark", () => {
    const result = runInlineScript({ mode: "system", prefersDark: true });
    expect(result.theme).toBe("pop");
    expect(result.mode).toBe("dark");
  });

  it("paints light for system mode when the OS prefers light", () => {
    const result = runInlineScript({ mode: "system", prefersDark: false });
    expect(result.mode).toBe("light");
  });

  it("paints dark for a stored dark mode on the high-contrast theme", () => {
    const result = runInlineScript({ theme: "mytutor-contrast", mode: "dark" });
    expect(result.theme).toBe("mytutor-contrast");
    expect(result.mode).toBe("dark");
  });

  it("treats an unknown stored mode as light", () => {
    const result = runInlineScript({ mode: "sepia", prefersDark: true });
    expect(result.mode).toBe("light");
  });
});

describe("ThemeScript single product theme", () => {
  it("applies the same theme with the product flag set or unset", () => {
    withProductFlag("1", () => {
      expect(isProductMode()).toBe(true);
      expect(runInlineScript({ theme: "dark", prefersDark: true }).theme).toBe("pop");
    });
    withProductFlag(undefined, () => {
      expect(isProductMode()).toBe(false);
      expect(runInlineScript({ theme: "glass" }).theme).toBe("pop");
    });
  });

  it("agrees with getSystemTheme() when nothing is stored", () => {
    expect(runInlineScript({}).stored).toBe(getSystemTheme());
  });
});

// The inline script repeats the theme and mode rules in plain JS (it cannot
// import). This table pins it to the lib/theme functions for every stored
// combination, so the two copies cannot drift apart silently.
describe("ThemeScript agrees with lib/theme for every stored combination", () => {
  const storedThemes: (string | undefined)[] = [
    ...THEME_IDS,
    "snow",
    "light",
    "dark",
    "glass",
    "neon",
    undefined,
  ];
  const storedModes: (string | undefined)[] = ["light", "dark", "system", "junk", undefined];

  it("resolves data-theme and data-mode exactly as normalizeTheme and resolveMode do", () => {
    for (const storedTheme of storedThemes) {
      for (const storedMode of storedModes) {
        for (const prefersDark of [true, false]) {
          const result = runInlineScript({ theme: storedTheme, mode: storedMode, prefersDark });
          const label = `theme=${storedTheme} mode=${storedMode} prefersDark=${prefersDark}`;
          expect(result.theme, label).toBe(normalizeTheme(storedTheme));
          expect(result.mode, label).toBe(
            resolveMode(storedMode as ColorMode, normalizeTheme(storedTheme), prefersDark),
          );
        }
      }
    }
  });
});
