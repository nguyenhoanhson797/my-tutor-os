import test from "node:test";
import assert from "node:assert/strict";

import {
  appearanceThemeIds,
  applyThemeToDocument,
  getStoredColorMode,
  getStoredTheme,
  getSystemTheme,
  normalizeColorMode,
  resolveMode,
  THEME_IDS,
} from "@/shared/design/theme";

function withStoredValue(value: string, run: () => void): void {
  const values = new Map<string, string>([["mytutoros-theme", value]]);
  const globals = globalThis as unknown as { window?: unknown };
  globals.window = {
    localStorage: { getItem: (key: string) => values.get(key) ?? null },
  };
  try {
    run();
  } finally {
    delete globals.window;
  }
}

test("getStoredTheme resolves a stored mytutor preference", () => {
  withStoredValue("mytutor", () => {
    assert.equal(getStoredTheme(), "mytutor");
  });
});

test("getStoredTheme resolves the registered high-contrast theme", () => {
  withStoredValue("mytutor-contrast", () => {
    assert.equal(getStoredTheme(), "mytutor-contrast");
  });
});

test("getStoredTheme maps a stored legacy theme to the default", () => {
  withStoredValue("snow", () => {
    assert.equal(getStoredTheme(), "pop");
  });
  withStoredValue("dark", () => {
    assert.equal(getStoredTheme(), "pop");
  });
});

test("the product default is pop in every mode", () => {
  assert.equal(getSystemTheme(), "pop");
});

test("the appearance picker offers the four built-in themes in picker order", () => {
  const expected = ["pop", "mytutor", "friendly", "mytutor-contrast"];
  assert.deepEqual(appearanceThemeIds(true), expected);
  assert.deepEqual(appearanceThemeIds(false), expected);
});

test("the theme registry includes every selectable id", () => {
  assert.ok(THEME_IDS.includes("pop"));
  assert.ok(THEME_IDS.includes("mytutor"));
  assert.ok(THEME_IDS.includes("friendly"));
  assert.ok(THEME_IDS.includes("mytutor-contrast"));
});

test("applying a theme writes data-theme and clears legacy classes", () => {
  const classes = new Set(["dark", "theme-snow", "theme-glass"]);
  const dataset: Record<string, string> = {};
  const documentStub = {
    documentElement: {
      dataset,
      style: {} as Record<string, string>,
      classList: {
        add: (...names: string[]) => names.forEach(name => classes.add(name)),
        remove: (...names: string[]) => names.forEach(name => classes.delete(name)),
      },
    },
    // A built-in switch looks up the runtime style by id; this stub has none.
    getElementById: () => null,
  };
  const globals = globalThis as unknown as { document?: unknown };
  globals.document = documentStub;
  try {
    applyThemeToDocument("mytutor");
    assert.deepEqual([...classes], ["theme-mytutor"]);
    assert.equal(dataset.theme, "mytutor");
    applyThemeToDocument("snow"); // stored legacy values resolve to the default (pop)
    assert.equal(dataset.theme, "pop");
    assert.deepEqual([...classes], ["theme-mytutor"]);
    applyThemeToDocument("mytutor-contrast");
    assert.equal(dataset.theme, "mytutor-contrast");
    assert.deepEqual([...classes], ["theme-mytutor"]);
  } finally {
    delete globals.document;
  }
});

test("normalizeColorMode accepts light, dark and system and defaults to light", () => {
  assert.equal(normalizeColorMode("dark"), "dark");
  assert.equal(normalizeColorMode("system"), "system");
  assert.equal(normalizeColorMode("sepia"), "light");
  assert.equal(normalizeColorMode(undefined), "light");
});

test("getStoredColorMode reads the stored mode and defaults to light", () => {
  const globals = globalThis as unknown as { window?: unknown };
  globals.window = {
    localStorage: { getItem: (key: string) => (key === "mytutoros-color-mode" ? "system" : null) },
  };
  try {
    assert.equal(getStoredColorMode(), "system");
  } finally {
    delete globals.window;
  }
  assert.equal(getStoredColorMode(), "light");
});

test("resolveMode follows the OS only in system mode and keeps light-only themes light", () => {
  assert.equal(resolveMode("system", "pop", true), "dark");
  assert.equal(resolveMode("system", "pop", false), "light");
  assert.equal(resolveMode("dark", "mytutor", false), "dark");
  assert.equal(resolveMode("light", "pop", true), "light");
});
