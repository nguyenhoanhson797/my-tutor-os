import fs from "node:fs";
import path from "node:path";

function listJsonFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...listJsonFiles(full));
    else if (ent.isFile() && ent.name.endsWith(".json")) out.push(full);
  }
  return out;
}

function loadJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function flattenKeys(obj, prefix = "") {
  const keys = [];
  if (!obj || typeof obj !== "object") return keys;
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) keys.push(...flattenKeys(v, next));
    else keys.push(next);
  }
  return keys;
}

function toRel(p, root) {
  return path.relative(root, p).replaceAll("\\", "/");
}

const webRoot = path.resolve(process.cwd());
const localesRoot = path.join(webRoot, "locales");
const enRoot = path.join(localesRoot, "en");
const zhRoot = path.join(localesRoot, "zh");
const LOCALES = ["en", "zh", "de", "fr", "pl", "uk", "vi"];
const PLURAL = /_(zero|one|two|few|many|other)$/;

if (!fs.existsSync(enRoot) || !fs.existsSync(zhRoot)) {
  console.error(`[i18n:parity] Missing locales roots: ${enRoot} or ${zhRoot}`);
  process.exit(2);
}

let ok = true;

function reportKeyMismatch(label, missingKeys, extraKeys) {
  if (!missingKeys.length && !extraKeys.length) return;
  ok = false;
  console.error(`[i18n:parity] Key mismatch in ${label}`);
  if (missingKeys.length) {
    console.error("  Missing keys:");
    for (const k of missingKeys) console.error(`  - ${k}`);
  }
  if (extraKeys.length) {
    console.error("  Extra keys:");
    for (const k of extraKeys) console.error(`  - ${k}`);
  }
}

// Top-level files (app, settings, common, activity) stay a matching set between
// en and zh; catalogs are the per-locale chunks under catalogs/.
const enFiles = listJsonFiles(enRoot).map((p) => toRel(p, enRoot)).sort();
const zhFiles = listJsonFiles(zhRoot).map((p) => toRel(p, zhRoot)).sort();
const missingInZh = enFiles.filter((f) => !zhFiles.includes(f));
const extraInZh = zhFiles.filter((f) => !enFiles.includes(f));
if (missingInZh.length) {
  ok = false;
  console.error("[i18n:parity] Missing zh files:");
  for (const f of missingInZh) console.error(`- ${f}`);
}
if (extraInZh.length) {
  ok = false;
  console.error("[i18n:parity] Extra zh files:");
  for (const f of extraInZh) console.error(`- ${f}`);
}

function catalogFiles(locale) {
  return listJsonFiles(path.join(localesRoot, locale, "catalogs"))
    .map((p) => toRel(p, path.join(localesRoot, locale, "catalogs")))
    .sort();
}

// Every locale ships the same per-surface catalog chunks as English, even when
// a surface has no identity-only entries in that locale (the file is `{}`).
const enCatalogFiles = catalogFiles("en");
for (const locale of LOCALES) {
  if (locale === "en") continue;
  const files = catalogFiles(locale);
  const missing = enCatalogFiles.filter((f) => !files.includes(f));
  const extra = files.filter((f) => !enCatalogFiles.includes(f));
  if (missing.length || extra.length) {
    ok = false;
    console.error(`[i18n:parity] Catalog file mismatch in ${locale}`);
    for (const f of missing) console.error(`  - missing: ${f}`);
    for (const f of extra) console.error(`  - extra: ${f}`);
  }
}

// en/zh still compare per-file keys for the files that were not split (common,
// activity). app and settings are checked through the merged runtime namespace
// below because the identity-only entries move into the surface catalogs.
for (const rel of enFiles) {
  if (!zhFiles.includes(rel)) continue;
  if (rel.startsWith("catalogs/") || rel === "app.json" || rel === "settings.json") continue;
  const enKeys = new Set(flattenKeys(loadJson(path.join(enRoot, rel))));
  const zhKeys = new Set(flattenKeys(loadJson(path.join(zhRoot, rel))));
  reportKeyMismatch(
    rel,
    [...enKeys].filter((k) => !zhKeys.has(k)).sort(),
    [...zhKeys].filter((k) => !enKeys.has(k)).sort(),
  );
}

/** The runtime app namespace: core app + core settings + every surface catalog. */
function appNamespace(locale) {
  const dir = path.join(localesRoot, locale);
  const merged = { ...loadJson(path.join(dir, "app.json")), ...loadJson(path.join(dir, "settings.json")) };
  for (const file of listJsonFiles(path.join(dir, "catalogs")).sort()) {
    Object.assign(merged, loadJson(file));
  }
  return merged;
}

for (const locale of LOCALES) {
  const dir = path.join(localesRoot, locale, "catalogs");
  for (const file of listJsonFiles(dir)) {
    const entries = loadJson(file);
    for (const [key, value] of Object.entries(entries)) {
      if (value !== key || /\{\{/.test(String(value)) || PLURAL.test(key)) {
        ok = false;
        console.error(
          `[i18n:parity] Catalog entry in ${locale}/catalogs/${path.basename(file)} is not identity-only: ${JSON.stringify(key)}`,
        );
      }
    }
  }
}

const enApp = appNamespace("en");
const enKeys = new Set(flattenKeys(enApp));
const isPluralOfEn = (key) => {
  const match = key.match(PLURAL);
  if (!match) return false;
  const stem = key.slice(0, -match[0].length);
  return enKeys.has(`${stem}_one`) || enKeys.has(`${stem}_other`);
};
for (const locale of ["zh", "de", "fr", "pl", "uk", "vi"]) {
  const localeEntries = appNamespace(locale);
  const localeKeys = new Set(flattenKeys(localeEntries));
  const missingKeys = [...enKeys].filter((k) => !localeKeys.has(k)).sort();
  const extraKeys = [...localeKeys].filter((k) => !enKeys.has(k) && !isPluralOfEn(k)).sort();
  if (missingKeys.length || extraKeys.length) {
    ok = false;
    console.error(`[i18n:parity] app namespace key mismatch in ${locale}`);
    for (const k of missingKeys) console.error(`  - missing: ${k}`);
    for (const k of extraKeys) console.error(`  - extra: ${k}`);
  }
}

if (!ok) process.exit(1);
console.log("[i18n:parity] OK");
