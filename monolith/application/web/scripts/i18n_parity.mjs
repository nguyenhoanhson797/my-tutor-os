import fs from "node:fs";
import path from "node:path";

function listJsonFiles(dir) {
  const out = [];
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

if (!fs.existsSync(enRoot) || !fs.existsSync(zhRoot)) {
  console.error(`[i18n:parity] Missing locales roots: ${enRoot} or ${zhRoot}`);
  process.exit(2);
}

const enFiles = listJsonFiles(enRoot).map((p) => toRel(p, enRoot)).sort();
const zhFiles = listJsonFiles(zhRoot).map((p) => toRel(p, zhRoot)).sort();

const missingInZh = enFiles.filter((f) => !zhFiles.includes(f));
const extraInZh = zhFiles.filter((f) => !enFiles.includes(f));

let ok = true;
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

for (const rel of enFiles) {
  if (!zhFiles.includes(rel)) continue;
  const enPath = path.join(enRoot, rel);
  const zhPath = path.join(zhRoot, rel);
  const enJson = loadJson(enPath);
  const zhJson = loadJson(zhPath);
  const enKeys = new Set(flattenKeys(enJson));
  const zhKeys = new Set(flattenKeys(zhJson));

  const missingKeys = [...enKeys].filter((k) => !zhKeys.has(k)).sort();
  const extraKeys = [...zhKeys].filter((k) => !enKeys.has(k)).sort();

  if (missingKeys.length || extraKeys.length) {
    ok = false;
    console.error(`[i18n:parity] Key mismatch in ${rel}`);
    if (missingKeys.length) {
      console.error("  Missing zh keys:");
      for (const k of missingKeys) console.error(`  - ${k}`);
    }
    if (extraKeys.length) {
      console.error("  Extra zh keys:");
      for (const k of extraKeys) console.error(`  - ${k}`);
    }
  }
}

// Every locale's app.json must carry every en key. A locale may add a CLDR plural
// category (_zero/_one/_two/_few/_many/_other) only where en has the same stem.
const PLURAL = /_(zero|one|two|few|many|other)$/;
const appEn = new Set(flattenKeys(loadJson(path.join(enRoot, "app.json"))));
const isPluralOfEn = (key) => {
  const match = key.match(PLURAL);
  if (!match) return false;
  const stem = key.slice(0, -match[0].length);
  return appEn.has(`${stem}_one`) || appEn.has(`${stem}_other`);
};
for (const locale of ["zh", "de", "fr", "pl", "uk", "vi"]) {
  const appPath = path.join(localesRoot, locale, "app.json");
  const localeKeys = new Set(flattenKeys(loadJson(appPath)));
  const missingKeys = [...appEn].filter((k) => !localeKeys.has(k)).sort();
  const extraKeys = [...localeKeys].filter((k) => !appEn.has(k) && !isPluralOfEn(k)).sort();
  if (missingKeys.length || extraKeys.length) {
    ok = false;
    console.error(`[i18n:parity] app.json key mismatch in ${locale}`);
    for (const k of missingKeys) console.error(`  - missing: ${k}`);
    for (const k of extraKeys) console.error(`  - extra: ${k}`);
  }
}

if (!ok) process.exit(1);
console.log("[i18n:parity] OK");
