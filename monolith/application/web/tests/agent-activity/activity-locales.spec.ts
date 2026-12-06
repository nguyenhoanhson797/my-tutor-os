import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The activity catalog (item 79, memo §1): a new namespace, all seven locales,
 * no `app.json` edit. `i18n:parity` compares en and zh only (the repo's own
 * catalogs drift elsewhere), so this spec is what holds the drawer's own file to
 * all seven, key for key and placeholder for placeholder.
 */

const LOCALES = ["en", "zh", "de", "fr", "pl", "uk", "vi"] as const;

function catalog(locale: string): Record<string, string> {
  const file = path.resolve(process.cwd(), "locales", locale, "activity.json");
  return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, string>;
}

function placeholders(value: string): Set<string> {
  return new Set([...value.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map(match => match[1].trim()));
}

describe("activity catalog", () => {
  const en = catalog("en");
  const enKeys = Object.keys(en).sort();

  it("every locale has the same keys as English", () => {
    for (const locale of LOCALES) {
      if (locale === "en") continue;
      const keys = Object.keys(catalog(locale)).sort();
      expect(keys, `${locale}/activity.json keys`).toEqual(enKeys);
    }
  });

  it("every locale keeps English's interpolation placeholders on every key", () => {
    for (const locale of LOCALES) {
      if (locale === "en") continue;
      const entries = catalog(locale);
      for (const [key, english] of Object.entries(en)) {
        const expected = placeholders(english);
        const actual = placeholders(entries[key] ?? "");
        expect([...actual].sort(), `${locale}: ${key}`).toEqual([...expected].sort());
      }
    }
  });

  it("no locale leaves a value as the key itself (an untranslated placeholder)", () => {
    for (const locale of LOCALES) {
      const entries = catalog(locale);
      for (const [key, value] of Object.entries(entries)) {
        // A handful of values are intentionally identical in a language (e.g.
        // "ok", "Live", "Chat"); only keys that look like namespace keys are
        // suspicious when echoed back.
        if (/^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)+$/.test(key)) {
          expect(value, `${locale}: ${key}`).not.toBe(key);
        }
      }
    }
  });

  it("the German catalog avoids the em dash and the formal address", () => {
    const de = catalog("de");
    const text = Object.values(de).join("\n");
    expect(text.includes("—"), "em dash in de/activity.json").toBe(false);
    // The formal "Sie" shapes the repo's German quality test also guards.
    for (const pattern of [/\b[A-Za-zÄÖÜäöüß][a-zäöüß]*(?:en|e|t)\s+Sie\b/u, /\bSie\s+(?:können|müssen|sollten|haben)\b/u]) {
      expect(pattern.test(text), `formal address in de/activity.json: ${pattern}`).toBe(false);
    }
  });
});
