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
// The per-surface catalogs every locale ships, even when a surface has no
// identity-only entries in that locale (the file is `{}`). Must match the
// imports in i18n/init.ts and the list in tests/locale-catalog-split.spec.ts.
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

// Every locale ships the same per-surface catalog chunks, even when a surface
// has no identity-only entries in that locale (the file is `{}`).
const expectedCatalogs = SURFACES.map((surface) => `${surface}.json`).sort();
for (const locale of LOCALES) {
  const files = catalogFiles(locale);
  const missing = expectedCatalogs.filter((f) => !files.includes(f));
  const extra = files.filter((f) => !expectedCatalogs.includes(f));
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
  for (const surface of SURFACES) {
    const file = path.join(dir, "catalogs", `${surface}.json`);
    if (!fs.existsSync(file)) continue;
    Object.assign(merged, loadJson(file));
  }
  return merged;
}

// A catalog may hold identity-only entries only, a key may not appear in both a
// core file and a catalog (the merge would hide the duplicate), and no core
// file may keep an identity-only row the split should have moved.
for (const locale of LOCALES) {
  const dir = path.join(localesRoot, locale);
  const core = {
    ...loadJson(path.join(dir, "app.json")),
    ...loadJson(path.join(dir, "settings.json")),
  };
  for (const surface of SURFACES) {
    const file = path.join(dir, "catalogs", `${surface}.json`);
    if (!fs.existsSync(file)) continue;
    for (const [key, value] of Object.entries(loadJson(file))) {
      if (value !== key || /\{\{/.test(String(value)) || PLURAL.test(key)) {
        ok = false;
        console.error(
          `[i18n:parity] Catalog entry in ${locale}/catalogs/${surface}.json is not identity-only: ${JSON.stringify(key)}`,
        );
      }
      if (Object.hasOwn(core, key)) {
        ok = false;
        console.error(
          `[i18n:parity] ${locale}/catalogs/${surface}.json duplicates a core key: ${JSON.stringify(key)}`,
        );
      }
    }
  }
  for (const [key, value] of Object.entries(core)) {
    if (value === key && !/\{\{/.test(String(value)) && !PLURAL.test(key)) {
      ok = false;
      console.error(
        `[i18n:parity] ${locale} core file still holds identity-only ${JSON.stringify(key)}`,
      );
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

// en vs zh is the strict pair: the old per-file comparison covered app.json and
// settings.json for these two, so the merged namespace must match exactly.
{
  const zhEntries = appNamespace("zh");
  const zhKeys = new Set(flattenKeys(zhEntries));
  const missing = [...enKeys].filter((k) => !zhKeys.has(k)).sort();
  const extra = [...zhKeys].filter((k) => !enKeys.has(k) && !isPluralOfEn(k)).sort();
  if (missing.length || extra.length) {
    ok = false;
    console.error("[i18n:parity] app namespace key mismatch in zh");
    for (const k of missing) console.error(`  - missing: ${k}`);
    for (const k of extra) console.error(`  - extra: ${k}`);
  }
}

// The other locales were compared on app.json only before the split (settings
// was never a cross-locale assertion), and main's settings catalogs carry two
// pre-existing asymmetries that must stay visible without blocking the split:
// English's identity-only "Not configured yet" has no de/fr/pl/uk/vi row, and
// those locales ship their own identity rows English has no key for. Both are
// pinned by exact key name, so any NEW drift still fails and shrinking a pin is
// the visible cleanup. Everything else is strict through the merged namespace.
const PINNED_IDENTITY_GAPS = {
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
};
for (const locale of ["zh", "de", "fr", "pl", "uk", "vi"]) {
  const localeEntries = appNamespace(locale);
  const localeKeys = new Set(flattenKeys(localeEntries));
  const pinned = PINNED_IDENTITY_GAPS[locale] ?? { missing: [], extra: [] };
  const missingKeys = [...enKeys]
    .filter((k) => !localeKeys.has(k) && !pinned.missing.includes(k))
    .sort();
  const extraKeys = [...localeKeys]
    .filter((k) => !enKeys.has(k) && !isPluralOfEn(k) && !pinned.extra.includes(k))
    .sort();
  if (missingKeys.length || extraKeys.length) {
    ok = false;
    console.error(`[i18n:parity] app namespace key mismatch in ${locale}`);
    for (const k of missingKeys) console.error(`  - missing: ${k}`);
    for (const k of extraKeys) console.error(`  - extra: ${k}`);
  }
}

if (!ok) process.exit(1);
console.log("[i18n:parity] OK");
