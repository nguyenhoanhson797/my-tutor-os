import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { ensureLanguage, initI18n } from "@/i18n/init";
import { localeCatalogFiles, loadLocaleBundle } from "./helpers/locale-files";

const LOCALES = ["en", "zh", "fr", "de", "uk", "pl", "vi"];
const PLURAL = /_(zero|one|two|few|many|other)$/;
const SURFACES = [
  "app-root",
  "design",
  "learner",
  "market",
  "multi",
  "operator",
  "other",
  "platform",
  "settings",
  "shell",
  "studio",
  "unused",
];

function readLocaleFile(locale: string, ...parts: string[]): Record<string, string> {
  return JSON.parse(
    readFileSync(path.join(process.cwd(), "locales", locale, ...parts), "utf8"),
  ) as Record<string, string>;
}

describe("locale split into core catalogs and surface chunks", () => {
  it("ships the same surface catalog files for every locale", () => {
    for (const locale of LOCALES) {
      expect(localeCatalogFiles(process.cwd(), locale), locale).toEqual(
        SURFACES.map((surface) => `${surface}.json`).sort(),
      );
    }
  });

  it("keeps only identity-only entries in catalogs and leaves translations, templates and plurals in core", () => {
    for (const locale of LOCALES) {
      const core = {
        ...readLocaleFile(locale, "app.json"),
        ...readLocaleFile(locale, "settings.json"),
      };
      for (const surface of SURFACES) {
        const catalog = readLocaleFile(locale, "catalogs", `${surface}.json`);
        for (const [key, value] of Object.entries(catalog)) {
          expect(value, `${locale}/${surface}: ${key}`).toBe(key);
          expect(key, `${locale}/${surface}: ${key}`).not.toContain("{{");
          expect(PLURAL.test(key), `${locale}/${surface}: ${key}`).toBe(false);
          expect(Object.hasOwn(core, key), `${locale}/${surface}: duplicate ${key}`).toBe(false);
        }
      }
      for (const [key, value] of Object.entries(core)) {
        const identityOnly = value === key && !/\{\{/.test(value) && !PLURAL.test(key);
        expect(identityOnly, `${locale} core still holds identity-only ${JSON.stringify(key)}`).toBe(false);
      }
    }
  });

  it("keeps the runtime namespace complete in all seven locales", () => {
    const english = loadLocaleBundle(process.cwd(), "en");
    const englishKeys = new Set(Object.keys(english));
    const isPlural = (key: string) => {
      const match = key.match(PLURAL);
      if (!match) return false;
      const stem = key.slice(0, -match[0].length);
      return englishKeys.has(`${stem}_one`) || englishKeys.has(`${stem}_other`);
    };
    for (const locale of LOCALES) {
      const bundle = loadLocaleBundle(process.cwd(), locale);
      const missing = [...englishKeys].filter((key) => !Object.hasOwn(bundle, key));
      const extra = Object.keys(bundle).filter(
        (key) => !englishKeys.has(key) && !isPlural(key),
      );
      expect(missing, `${locale} missing`).toEqual([]);
      expect(extra, `${locale} extra`).toEqual([]);
    }
  });
});

describe("locale runtime loading", () => {
  it("does not load English identity-only catalog entries and resolves them to their key", () => {
    const i18n = initI18n("en");
    const bundle = i18n.getResourceBundle("en", "app") as Record<string, string>;
    // "Welcome back" is identity-only in English and lives in catalogs/shell.json.
    expect(readLocaleFile("en", "catalogs", "shell.json")).toHaveProperty("Welcome back", "Welcome back");
    expect(bundle).not.toHaveProperty("Welcome back");
    expect(i18n.t("Welcome back")).toBe("Welcome back");
    // Explicitly translated English entries stay in core.
    expect(bundle["common.save"]).toBe("Save");
  });

  it("loads core plus all surface catalogs for a non-English locale", async () => {
    const i18n = initI18n("zh");
    await ensureLanguage("zh");
    const zh = i18n.getResourceBundle("zh", "app") as Record<string, string>;
    const expected = loadLocaleBundle(process.cwd(), "zh");
    expect(zh).toEqual(expected);

    const zhCatalog = readLocaleFile("zh", "catalogs", "shell.json");
    const [catalogKey, catalogValue] = Object.entries(zhCatalog)[0] ?? [];
    expect(catalogKey).toBeTruthy();
    expect(zh[catalogKey]).toBe(catalogValue);
    expect(i18n.getFixedT("zh", "app")("Welcome back")).toBe("欢迎回来");
    expect(i18n.getFixedT("zh", "app")("System memory")).toBe(expected["System memory"]);
  });
});
