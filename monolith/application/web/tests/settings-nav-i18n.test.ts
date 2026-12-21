import test from "node:test";
import assert from "node:assert/strict";

import { SETTINGS_PAGE_TEXT } from "../features/settings/navigation/settings-registry";
import { SETTINGS_PAGE_GROUPS } from "../features/settings/navigation/settings-pages";
import { loadLocaleBundle } from "./helpers/locale-files";

const LOCALES = ["en", "zh", "fr", "de", "uk", "pl", "vi"];

/**
 * The pages whose rail text is translated. `learner-profile` and `guardian`
 * are conditional leaves: the access check hides them in the shipped runtime,
 * but their keys still exist so a learner or guardian account gets a
 * translated rail rather than an English fallback. `agent` is not listed: the
 * AI agent page became AI & Models under its plan name, and the old name's
 * strings retire with it.
 */
const RAIL_PAGES = [
  "general",
  "usage-limits",
  "memory",
  "learner-profile",
  "guardian",
  "ai-models",
  "agents",
  "skills-tools",
  "me-privacy",
  "usage-status",
];

function railKeys(): string[] {
  const keys = new Set<string>();
  for (const page of Object.values(SETTINGS_PAGE_TEXT)) {
    keys.add(page.labelKey);
    keys.add(page.blurbKey);
  }
  for (const group of SETTINGS_PAGE_GROUPS) keys.add(group.labelKey);
  return [...keys].sort();
}

function load(locale: string): Record<string, string> {
  // The runtime namespace: the rail entries are authored translations in the
  // settings core catalog, merged with the surface catalogs at runtime.
  return loadLocaleBundle(process.cwd(), locale);
}

test("the rail text catalog covers every page that can appear in the rail", () => {
  assert.deepEqual(Object.keys(SETTINGS_PAGE_TEXT).sort(), [...RAIL_PAGES].sort());
  // Each page x label + blurb, plus the group labels.
  assert.equal(railKeys().length, RAIL_PAGES.length * 2 + SETTINGS_PAGE_GROUPS.length);
});

test("every rail string exists and is non-empty in all seven catalogs", () => {
  const keys = railKeys();
  for (const locale of LOCALES) {
    const entries = load(locale);
    for (const key of keys) {
      assert.ok(
        Object.hasOwn(entries, key),
        `${locale} settings catalog is missing ${key}`,
      );
      assert.ok(
        String(entries[key]).trim().length > 0,
        `${locale} settings catalog has an empty ${key}`,
      );
    }
  }
});
