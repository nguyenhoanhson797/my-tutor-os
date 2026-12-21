import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

function readJson(file: string): Record<string, string> {
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
}

/** Catalog chunk file names for a locale, sorted; empty when the locale has none. */
export function localeCatalogFiles(webRoot: string, locale: string): string[] {
  const dir = path.join(webRoot, "locales", locale, "catalogs");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort();
}

/**
 * The runtime app namespace for a locale: core app + core settings + every
 * identity-only surface catalog, in the same order `ensureLanguage` merges them.
 */
export function loadLocaleBundle(webRoot: string, locale: string): Record<string, string> {
  const dir = path.join(webRoot, "locales", locale);
  const entries: Record<string, string> = {};
  const appFile = path.join(dir, "app.json");
  if (existsSync(appFile)) Object.assign(entries, readJson(appFile));
  const settingsFile = path.join(dir, "settings.json");
  if (existsSync(settingsFile)) Object.assign(entries, readJson(settingsFile));
  for (const name of localeCatalogFiles(webRoot, locale)) {
    Object.assign(entries, readJson(path.join(dir, "catalogs", name)));
  }
  return entries;
}
