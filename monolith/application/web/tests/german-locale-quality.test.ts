import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { loadLocaleBundle, localeCatalogFiles } from "./helpers/locale-files";

function findGermanCatalog(): string {
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    const candidate = path.join(dir, "locales", "de", "app.json");
    if (fs.existsSync(candidate)) return candidate;
    dir = path.dirname(dir);
  }
  throw new Error("could not locate locales/de/app.json");
}

// The runtime namespace: core app + core settings + every surface catalog, so a
// quality check sees the same strings a German reader sees.
const germanFile = findGermanCatalog();
const WEB_ROOT = path.dirname(path.dirname(path.dirname(germanFile)));
const catalog = loadLocaleBundle(WEB_ROOT, "de");

// The two copy-quality guards below started life against locales/de/app.json
// alone. The catalog split moved that file's identity-only rows into
// catalogs/<surface>.json, so their faithful scope now is core app.json plus
// every surface catalog: exactly the strings those guards used to see. Core
// settings.json is out of scope because the guards never read it, and it holds
// pre-existing formal-address and em-dash copy from the provider/settings kit
// that is a separate cleanup, not something the split introduced.
const copyGuardScope: Record<string, string> = (() => {
  const dir = path.join(WEB_ROOT, "locales", "de");
  const scoped = JSON.parse(fs.readFileSync(path.join(dir, "app.json"), "utf8")) as Record<
    string,
    string
  >;
  for (const name of localeCatalogFiles(WEB_ROOT, "de")) {
    Object.assign(scoped, JSON.parse(fs.readFileSync(path.join(dir, "catalogs", name), "utf8")));
  }
  return scoped;
})();

test("German activity labels describe actions in progress", () => {
  assert.equal(catalog["Reading skill"], "Skill wird gelesen");
  assert.equal(catalog["Reading source"], "Quelle wird gelesen");
  assert.equal(catalog["Writing file"], "Datei wird geschrieben");
  assert.equal(catalog["Listing files"], "Dateien werden aufgelistet");
  assert.equal(catalog["Writing note"], "Notiz wird geschrieben");
  assert.equal(catalog["Saving memory"], "Memory wird gespeichert");
  assert.equal(catalog["Brainstorming"], "Ideen werden gesammelt");
});

test("German catalog rejects known context-free machine translations", () => {
  const text = Object.values(catalog).join("\n");
  // Each of these is what a translator without context produces for a term of
  // art: RAG as a cloth, LLM as a law degree, a git branch as a bank branch.
  // Matched on word boundaries: German compounds legitimately contain these
  // letter sequences ("ausklappen" ends in "klappen", not in "Lappen").
  const forbidden = [
    "Lappen",
    "Wertmarke",
    "Filiale",
    "Kodex",
    "Master of Laws",
    "Klapprechner",
    "Endstelle",
    "Einbettung",
    "Aufforderungstext",
  ];
  for (const term of forbidden) {
    assert.equal(
      new RegExp(`\\b${term}\\b`, "iu").test(text),
      false,
      `Found rejected machine translation: ${term}`,
    );
  }
});

test("German UI keeps one term per concept", () => {
  const text = Object.values(copyGuardScope).join("\n");
  // The catalog was translated in several passes; these are the variants that
  // crept in and were normalised away. Keep them out.
  const offSpec = [
    "Wissensdatenbank",
    "Wissensbasis",
    "Konversation",
    "Lernendenprofil",
    "Erziehungsberechtigte",
    "Meisterungspfad",
  ];
  for (const fragment of offSpec) {
    assert.equal(
      text.includes(fragment),
      false,
      `Found off-glossary term: ${fragment}`,
    );
  }
});

// --- Formal address ("Sie") detection ---------------------------------------
//
// The German UI addresses the reader informally ("du"). Politeness is a class,
// not a list: enumerating the imperatives someone happened to think of is how
// eight formal strings shipped while this file was green. These rules describe
// the grammatical shape of formal address instead.
//
// The pronoun "Sie" meaning "they" is correct and must not be flagged, so a
// bare capital "Sie" proves nothing. Three shapes carry formal address:
//
//   1. Verb + "Sie"  — the polite imperative and the inverted question/consent
//      form: "Installieren Sie", "stimmen Sie", "akzeptieren Sie". Separating
//      them is futile: "versuchen Sie es erneut" is the same shape as
//      "stimmen Sie unseren ... zu", and both are formal.
//   2. "Sie" + modal — "Sie können", "Sie müssen", "Sie sollten", "Sie haben".
//      This form is needed because the verb-after-Sie wording can open a
//      sentence ("... nicht bestätigt. Sie können weiterhin ..."), where a rule
//      requiring a preceding word would miss it.
//   3. Capitalised "Ihr*" mid-sentence — "Ihres Sprachanbieters", "Ihrer Suche".
//
// Rules 1 and 2 require the formal capital "Sie": the "they" pronoun in these
// catalogs is sentence-initial and never takes this inversion, so it is out of
// their reach by construction.

/** A German verb-ish word: infinitive/imperative plural (-en), imperative
 *  singular (-e), or a third-person/imperative singular (-t). */
const GERMAN_VERB = String.raw`[A-Za-zÄÖÜäöüß][a-zäöüß]*(?:en|e|t)`;

/** Rule 1: a verb-immediately-followed-by-"Sie" pair ("Installieren Sie"). */
const VERB_BEFORE_SIE = new RegExp(String.raw`\b${GERMAN_VERB}\s+Sie\b`, "gu");

/** Rule 2: "Sie" followed by a modal or auxiliary ("Sie können"). */
const SIE_BEFORE_MODAL = /\bSie\s+(?:können|müssen|sollten|haben)\b/gu;

/** Rule 3, step 1: every capitalised "Ihr*" form, neutral about position. */
const CAPITAL_IHR = /\bIhr(?:e|en|em|er|es|nen)?\b/gu;

/** Is this position the start of a sentence or clause? German capitalises the
 *  pronoun "their" only there ("... bei Bedarf. Ihre Schemas kosten nichts"),
 *  so a boundary hit says nothing about politeness. */
function isClauseStart(text: string, index: number): boolean {
  let i = index - 1;
  while (i >= 0 && /\s/.test(text[i])) i--;
  if (i < 0) return true; // start of the string
  // Sentence and clause punctuation, including the catalog's "·" and dashes.
  if (/[.!?:;·•—–]/.test(text[i])) return true;
  // An opening quote or bracket starts a new capitalised unit.
  return /[("„‚«'»]/.test(text[i]);
}

/** Rule 3, step 2: the formal possessive. Mid-sentence, German writes "ihre"
 *  for "their" and reserves the capital for the polite possessive address —
 *  so a capitalised "Ihr*" that is NOT at a clause start is formal by
 *  construction, not by heuristic. This is what keeps "Ihre Unterseiten" and
 *  "Ihre Schemas" (both sentence-initial) legal. */
function formalPossessiveMatches(text: string): string[] {
  return [...text.matchAll(CAPITAL_IHR)]
    .filter(match => !isClauseStart(text, match.index))
    .map(match => match[0]);
}

/** Every formal-address match in one string, for assertions and messages. */
function formalAddressMatches(text: string): string[] {
  return [
    ...text.matchAll(VERB_BEFORE_SIE),
    ...text.matchAll(SIE_BEFORE_MODAL),
  ]
    .map(match => match[0].replace(/\s+/g, " "))
    .concat(formalPossessiveMatches(text));
}

/** Offending catalog entries as "key => value" lines. */
function formalAddressFindings(entries: Record<string, string>): string[] {
  return Object.entries(entries)
    .map(([key, value]) => {
      const matches = formalAddressMatches(value);
      return matches.length ? `${key} => ${value} [${matches.join(", ")}]` : "";
    })
    .filter(Boolean);
}

test("German UI uses the informal second person consistently", () => {  // One positive control per rule, so deleting or breaking any single rule
  // fails here instead of leaving the catalog check green because it checked
  // nothing. Cases 4-6 are shapes the old verb blocklist missed.
  const control: Record<string, string> = {
    "rule 1: imperative (verb + Sie)": "Installieren Sie die Abhängigkeiten.",
    "rule 1: lowercase verb + Sie":
      "Warten Sie einige Minuten und versuchen Sie es erneut.",
    "rule 1: inverted consent":
      "Mit der Erstellung eines Kontos stimmen Sie unseren",
    "rule 2: Sie + modal": "Sie können weiterhin private Entwurfskurse erstellen.",
    "rule 2: Sie + modal after a full stop":
      "Ihre E-Mail-Adresse ist nicht bestätigt. Sie können weiterhin arbeiten.",
    "rule 3: possessive mid-sentence": "Stimmen-ID Ihres Sprachanbieters",
    "rule 3: possessive after a verb": "Keine Blöcke entsprechen Ihrer Suche.",
  };
  for (const [shape, sample] of Object.entries(control)) {
    assert.notEqual(
      formalAddressMatches(sample).length,
      0,
      `Detector missed known formal address (${shape}): ${sample}`,
    );
  }

  // Negative control: correct German that must survive. The first four are the
  // "they" pronoun; the last three are capitalised "Ihr*" that German writes
  // that way only because a sentence or clause begins there.
  for (const allowed of [
    "Sie sind in deinem Space bereit: Öffne eine, um weiterzuchatten.",
    "Sie teilen sich die Unterhaltung, ziehen ihre Schlüsse aber eigenständig.",
    "Langsamer: Sie warten aufeinander",
    "Sie verlieren den Zugriff auf den Admin-Bereich.",
    "Diese Seite löschen? Ihre Unterseiten rücken eine Ebene nach oben.",
    "{{count}} erweiterte Tools laden bei Bedarf. Ihre Schemas kosten nichts, solange sie nicht genutzt werden.",
    "Verbinde gehostete MCP-Dienste mit deinem Konto: Ihre Tools werden für den Chat-Agent verfügbar.",
  ]) {
    assert.deepEqual(
      formalAddressMatches(allowed),
      [],
      `Detector flagged correct German: ${allowed}`,
    );
  }

  const findings = formalAddressFindings(copyGuardScope);
  assert.deepEqual(
    findings,
    [],
    `Found formal-address copy in the German catalog:\n${findings.join("\n")}`,
  );
});

test("German UI avoids the em dash", () => {
  // One string describes the literal "—" the usage table renders for a
  // missing measurement; that dash is the thing being named, not prose.
  const text = Object.entries(copyGuardScope)
    .filter(([key]) => !key.includes("Missing measurements appear as —"))
    .map(([, value]) => value)
    .join("\n");
  assert.equal(text.includes("—"), false, "Found em dash in German catalog");
});
