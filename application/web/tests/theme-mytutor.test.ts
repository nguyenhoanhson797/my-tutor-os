import test from "node:test";
import assert from "node:assert/strict";

import {
  appearanceThemeIds,
  applyThemeToDocument,
  getStoredTheme,
  getSystemTheme,
  THEME_IDS,
} from "@/lib/theme";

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

test("the shipped appearance picker offers the default theme only", () => {
  assert.deepEqual(appearanceThemeIds(true), ["pop"]);
  assert.deepEqual(appearanceThemeIds(false), ["pop"]);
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
