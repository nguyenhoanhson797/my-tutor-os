import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { ensureLanguage, initI18n } from "@/i18n/init";
import { localeCatalogFiles, loadLocaleBundle } from "./helpers/locale-files";

const LOCALES = ["en", "zh", "fr", "de", "uk", "pl", "vi"];
// Surfaces every locale ships a catalog for, even when it is `{}`. Must match
// SURFACES in scripts/i18n_parity.mjs and the imports in i18n/init.ts.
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

// The English app namespace before the split: core app + core settings + every
// surface catalog. Identity keys read back as themselves in English.
const englishKeys = new Set(Object.keys(loadLocaleBundle(process.cwd(), "en")));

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
          expect(key, `${locale}/${surface}: ${key}`).not.toMatch(
            /_(zero|one|two|few|many|other)$/,
          );
          // A core key and a catalog key would be a duplicate the merge hides.
          expect(Object.hasOwn(core, key), `${locale}/${surface}: duplicate ${key}`).toBe(false);
        }
      }
      // Nothing identity-only is left in a core file: it would be loaded twice.
      for (const [key, value] of Object.entries(core)) {
        const identityOnly =
          value === key && !/\{\{/.test(value) && !/_(zero|one|two|few|many|other)$/.test(key);
        expect(identityOnly, `${locale} core still holds identity-only ${JSON.stringify(key)}`).toBe(
          false,
        );
      }
    }
  });

  it("keeps the runtime namespace complete in all seven locales", () => {
    // Pre-existing settings asymmetries in main (PR #514 era), pinned by exact
    // key so the split never hides a NEW gap: English's identity-only
    // "Not configured yet" has no de/fr/pl/uk/vi row, and those locales ship
    // their own identity rows English has no key for. The parity script carries
    // the same pins.
    const PINNED = {
      de: {
        missing: ["Not configured yet"],
        extra: ["Der Standardpfad des Tutors", "Noch nicht konfiguriert"],
      },
      fr: {
        missing: ["Not configured yet"],
        extra: ["Le parcours par défaut du tuteur", "Pas encore configuré"],
      },
      pl: {
        missing: ["Not configured yet"],
        extra: ["Domyślna ścieżka korepetytora", "Jeszcze nie skonfigurowano"],
      },
      uk: {
        missing: ["Not configured yet"],
        extra: ["Шлях за замовчуванням для тьютора", "Ще не налаштовано"],
      },
      vi: {
        missing: ["Not configured yet"],
        extra: ["Đường dẫn mặc định của gia sư", "Chưa cấu hình"],
      },
    } as const;
    const isPlural = (key: string) => {
      const match = key.match(/_(zero|one|two|few|many|other)$/);
      if (!match) return false;
      const stem = key.slice(0, -match[0].length);
      return englishKeys.has(`${stem}_one`) || englishKeys.has(`${stem}_other`);
    };
    for (const locale of LOCALES) {
      const bundle = loadLocaleBundle(process.cwd(), locale);
      const pinned = PINNED[locale as keyof typeof PINNED] ?? { missing: [], extra: [] };
      const missing = [...englishKeys].filter(
        (key) => !Object.hasOwn(bundle, key) && !(pinned.missing as readonly string[]).includes(key),
      );
      const extra = Object.keys(bundle).filter(
        (key) =>
          !englishKeys.has(key) &&
          !isPlural(key) &&
          !(pinned.extra as readonly string[]).includes(key),
      );
      expect(missing, `${locale} missing`).toEqual([]);
      expect(extra, `${locale} extra`).toEqual([]);
      // A pin that no longer matches means the gap was cleaned up; drop the pin.
      for (const key of pinned.missing) {
        expect(Object.hasOwn(bundle, key), `${locale} pin ${key} is stale`).toBe(false);
      }
      for (const key of pinned.extra) {
        expect(Object.hasOwn(bundle, key), `${locale} pin ${key} is stale`).toBe(true);
      }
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
    expect(readLocaleFile("en", "app.json")).toHaveProperty("language.chinese", "中文");
  });

  it("loads core plus all surface catalogs for a non-English locale", async () => {
    const i18n = initI18n("zh");
    await ensureLanguage("zh");
    const zh = i18n.getResourceBundle("zh", "app") as Record<string, string>;
    const expected = loadLocaleBundle(process.cwd(), "zh");
    expect(zh).toEqual(expected);

    // A translated surface entry and a translated core entry both resolve.
    const zhShell = readLocaleFile("zh", "catalogs", "shell.json");
    const [catalogKey, catalogValue] = Object.entries(zhShell)[0] ?? [];
    expect(catalogKey).toBeTruthy();
    expect(zh[catalogKey!]).toBe(catalogValue);
    expect(i18n.getFixedT("zh", "app")("System memory")).toBe(expected["System memory"]);
  });
});
