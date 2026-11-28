import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

function findGermanCatalog(): string {
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    const candidate = path.join(dir, "locales", "de", "app.json");
    if (fs.existsSync(candidate)) return candidate;
    dir = path.dirname(dir);
  }
  throw new Error("could not locate locales/de/app.json");
}

const catalog = JSON.parse(
  fs.readFileSync(findGermanCatalog(), "utf8"),
) as Record<string, string>;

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
  const text = Object.values(catalog).join("\n");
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
// bare capital "Sie" proves nothing. Two shapes carry formal address:
//
//   1. Verb + "Sie"  — the polite imperative and the inverted question/consent
//      form: "Installieren Sie", "stimmen Sie", "akzeptieren Sie". Separating
//      them is futile: "versuchen Sie es erneut" is the same shape as
//      "stimmen Sie unseren ... zu", and both are formal.
//   2. "Sie" + modal — "Sie können", "Sie müssen", "Sie sollten", "Sie haben".
//      This form is needed because the verb-after-Sie wording can open a
//      sentence ("... nicht bestätigt. Sie können weiterhin ..."), where a rule
//      requiring a preceding word would miss it.
//
// Both shapes require the formal capital "Sie": the "they" pronoun in these
// catalogs is sentence-initial and never takes this inversion, so it is out of
// reach of rule 1 and rule 2 by construction.

/** A German verb-ish word: infinitive/imperative plural (-en), imperative
 *  singular (-e), or a third-person/imperative singular (-t). */
const GERMAN_VERB = String.raw`[A-Za-zÄÖÜäöüß][a-zäöüß]*(?:en|e|t)`;

/** Rule 1: a verb-immediately-followed-by-"Sie" pair ("Installieren Sie"). */
const VERB_BEFORE_SIE = new RegExp(String.raw`\b${GERMAN_VERB}\s+Sie\b`, "gu");

/** Rule 2: "Sie" followed by a modal or auxiliary ("Sie können"). */
const SIE_BEFORE_MODAL = /\bSie\s+(?:können|müssen|sollten|haben)\b/gu;

/** Every formal-address match in one string, for assertions and messages. */
function formalAddressMatches(text: string): string[] {
  return [
    ...text.matchAll(VERB_BEFORE_SIE),
    ...text.matchAll(SIE_BEFORE_MODAL),
  ].map(match => match[0].replace(/\s+/g, " "));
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

test("German UI uses the informal second person consistently", () => {
  // Positive control. Without this, deleting a regex above would leave the
  // catalog check below passing on everything — green because it checks
  // nothing. Each case is a known formal shape, including the two forms a
  // verb-list blocklist used to miss.
  const control: Record<string, string> = {
    "imperative (verb + Sie)": "Installieren Sie die Abhängigkeiten.",
    "lowercase verb + Sie": "Warten Sie einige Minuten und versuchen Sie es erneut.",
    "inverted consent": "Mit der Erstellung eines Kontos stimmen Sie unseren",
    "Sie + modal": "Sie können weiterhin private Entwurfskurse erstellen.",
    "Sie + modal after a full stop":
      "Ihre E-Mail-Adresse ist nicht bestätigt. Sie können weiterhin arbeiten.",
  };
  for (const [shape, sample] of Object.entries(control)) {
    assert.notEqual(
      formalAddressMatches(sample).length,
      0,
      `Detector missed known formal address (${shape}): ${sample}`,
    );
  }

  // Negative control: the pronoun "they" is correct German and must survive.
  for (const allowed of [
    "Sie sind in deinem Space bereit: Öffne eine, um weiterzuchatten.",
    "Sie teilen sich die Unterhaltung, ziehen ihre Schlüsse aber eigenständig.",
    "Langsamer: Sie warten aufeinander",
    "Diese Seite löschen? Ihre Unterseiten rücken eine Ebene nach oben.",
  ]) {
    assert.deepEqual(
      formalAddressMatches(allowed),
      [],
      `Detector flagged the "they" pronoun: ${allowed}`,
    );
  }

  const findings = formalAddressFindings(catalog);
  assert.deepEqual(
    findings,
    [],
    `Found formal-address copy in the German catalog:\n${findings.join("\n")}`,
  );
});

test("German UI avoids the em dash", () => {
  // One string describes the literal "—" the usage table renders for a
  // missing measurement; that dash is the thing being named, not prose.
  const text = Object.entries(catalog)
    .filter(([key]) => !key.includes("Missing measurements appear as —"))
    .map(([, value]) => value)
    .join("\n");
  assert.equal(text.includes("—"), false, "Found em dash in German catalog");
});
