import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/**
 * AI & Models on the shared settings kit (item 78, page 2 of six).
 *
 * The page keeps every control it had before the kit and adds only the layer
 * split: Essentials (the provider chooser, the provider/model form, the key
 * card) stay visible, and today's usage, the spend-caps hand-off and the
 * provider-profile editors sit one click away. These source contracts guard
 * that split and the things the page must not grow (a runtime panel, a
 * "use it for everything" toggle, a staged Changed/Reset affordance).
 */

const webRoot = process.cwd();

/**
 * A locale's app-namespace entries as the app resolves them: core app.json,
 * then core settings.json, then every surface catalog, the same order
 * `ensureLanguage` merges. The catalog split moves identity-only settings rows
 * (Save, Modes, Agents, "Try again", ...) out of settings.json, so reading that
 * file alone would miss copy the page really renders.
 */
function readLocaleBundle(locale: string): Record<string, string> {
  const dir = path.join(webRoot, "locales", locale);
  const entries: Record<string, string> = {};
  for (const name of ["app.json", "settings.json"]) {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) Object.assign(entries, JSON.parse(fs.readFileSync(file, "utf8")));
  }
  const catalogsDir = path.join(dir, "catalogs");
  if (fs.existsSync(catalogsDir)) {
    for (const name of fs.readdirSync(catalogsDir).filter((n) => n.endsWith(".json")).sort()) {
      Object.assign(entries, JSON.parse(fs.readFileSync(path.join(catalogsDir, name), "utf8")));
    }
  }
  return entries;
}

const pagePath = path.join(
  webRoot,
  "features",
  "settings",
  "sections",
  "AgentSettingsSection.tsx",
);

function readPage() {
  return fs.readFileSync(pagePath, "utf8");
}

function readFile(...segments: string[]) {
  return fs.readFileSync(path.join(webRoot, ...segments), "utf8");
}

test("ai-models source contract: the page renders inside the kit shell", () => {
  const source = readPage();

  assert.match(source, /from\s+["']@\/features\/settings\/components\/kit["']/);
  assert.match(source, /<SettingsPageShell/);
  assert.match(source, /<\/SettingsPageShell>/);
  // The kit shell replaced the bare header; the page no longer mounts it.
  assert.doesNotMatch(source, /<SettingsPageHeader/);
  assert.match(source, /title=\{t\("AI & Models"\)\}/);
  // The existing description is carried into the shell unchanged.
  assert.match(
    source,
    /Choose the model the tutor uses, connect your own provider key, and watch what it spends\./,
  );
  // The page's own sparkle mark stays on the header.
  assert.match(source, /icon=\{<Sparkles/);
});

test("ai-models source contract: immediate apply, so the shell shows no staged affordances", () => {
  const source = readPage();

  // No staged value, badge or reset on this page: it saves through
  // "Save provider and model" and the key card, as it always has.
  assert.doesNotMatch(source, /useStagedSettings/);
  assert.doesNotMatch(source, /isStagedChanged/);
  assert.doesNotMatch(source, /changed=\{|onReset=\{/);
  assert.match(source, /Save provider and model/);
});

test("ai-models source contract: the provider chooser stays in Essentials", () => {
  const source = readPage();

  assert.match(source, /import EnginesWorkspace from "\.\/agent\/EnginesWorkspace"/);
  const shellIndex = source.indexOf("<SettingsPageShell");
  const workspaceIndex = source.indexOf("<EnginesWorkspace");
  const advancedIndex = source.indexOf("<Advanced");
  assert.notEqual(shellIndex, -1, "SettingsPageShell should be mounted");
  assert.notEqual(workspaceIndex, -1, "EnginesWorkspace should be mounted");
  assert.notEqual(advancedIndex, -1, "Advanced layer should be mounted");
  assert.ok(
    shellIndex < workspaceIndex && workspaceIndex < advancedIndex,
    "the EnginesWorkspace block is Essentials: outside and before the Advanced layer",
  );
  // The API provider's editor is still passed in as the detail pane.
  assert.match(source, /providerDetail=\{providerEditor\}/);
});

test("ai-models source contract: the key card is write-only and stays in Essentials", () => {
  const source = readPage();
  const cardPath = path.join(
    webRoot,
    "features",
    "settings",
    "sections",
    "agent",
    "AgentKeyCard.tsx",
  );
  const card = fs.readFileSync(cardPath, "utf8");

  const keySectionIndex = source.indexOf('title={t("Your provider key")}');
  const advancedIndex = source.indexOf("<Advanced");
  assert.notEqual(keySectionIndex, -1, "Your provider key section should exist");
  assert.ok(
    keySectionIndex < advancedIndex,
    "the key card is Essentials: it must render before the Advanced layer",
  );
  assert.match(source, /<AgentKeyCard/);
  // Write-only: only the last four characters are ever shown.
  assert.match(source, /last4: settings\.key_last4/);
  assert.match(card, /last4/);
  assert.doesNotMatch(source, /key_last4:\s*[^,]*api_key/);
  assert.match(card, /reveal \? "text" : "password"/);
  // A saved key never round-trips: the card is told only its last four.
  assert.doesNotMatch(card, /api_key:\s*(settings|status)/);
});

test("ai-models source contract: usage today and the caps link live behind Advanced", () => {
  const source = readPage();

  const advancedIndex = source.indexOf("<Advanced");
  const advancedCloseIndex = source.indexOf("</Advanced>");
  const usageIndex = source.indexOf('title={t("Usage today")}');
  const capsIndex = source.indexOf('href="/settings/usage-limits"');

  assert.notEqual(advancedCloseIndex, -1, "the Advanced layer should close");
  assert.notEqual(usageIndex, -1, "the Usage today section should exist");
  assert.notEqual(capsIndex, -1, "the usage-limits hand-off link should exist");
  assert.ok(
    advancedIndex < usageIndex && usageIndex < advancedCloseIndex,
    "Usage today renders inside the Advanced layer",
  );
  assert.ok(
    advancedIndex < capsIndex && capsIndex < advancedCloseIndex,
    "the usage-limits link renders inside the Advanced layer",
  );
  assert.match(source, /<AgentUsageCard usage=\{usage\}/);
  assert.match(source, /pageKey=\{advancedPageKey\}/);
  assert.match(source, /summary=/);
});

test("ai-models source contract: the loading skeleton, load error and agent-off notice remain", () => {
  const source = readPage();

  // A failed load is still an InlineAlert with a Try again action.
  assert.match(source, /tone="danger"/);
  assert.match(source, /Could not load the agent settings/);
  assert.match(source, /Try again/);
  // The first paint is still a skeleton, not an empty shell.
  assert.match(source, /aria-busy="true"/);
  assert.match(source, /<Skeleton/);
  // The agent-off notice is still a Callout.
  assert.match(source, /The agent is switched off right now/);
  assert.match(source, /<Callout/);
});

test("ai-models source contract: no runtime panel and no invented toggles", () => {
  const source = readPage();
  const surfaces = [
    source,
    readFile("features", "settings", "sections", "agent", "EnginesWorkspace.tsx"),
  ];

  for (const text of surfaces) {
    // The runtime panel was cut by the CTO scope decision (item 114): no binary
    // path, home, launch-argument or environment-variable editors anywhere.
    assert.doesNotMatch(text, /RuntimePanel/, "no runtime panel component");
    assert.doesNotMatch(text, /Binary path/i, "no binary-path editor");
    assert.doesNotMatch(text, /Launch arguments/i, "no launch-arguments editor");
    assert.doesNotMatch(text, /Environment variables/i, "no env-vars editor");
    assert.doesNotMatch(text, /Working directory/i, "no working-directory editor");
    // "Use it for everything" is not a built control: it must not be invented.
    assert.doesNotMatch(text, /Use it for everything/);
  }
});

test("ai-models source contract: Usage today is hidden, not unmounted, behind Advanced", () => {
  const source = readPage();

  // The card is data the page already loaded; collapsing the layer must not
  // take it out of the accessibility tree, so the layer keeps it mounted and
  // only hides it.
  assert.match(source, /keepMounted/);
  const kit = readFile("features", "settings", "components", "kit", "Advanced.tsx");
  const layer = readFile("features", "settings", "components", "SettingsLayers.tsx");
  assert.match(kit, /keepMounted = false/);
  assert.match(kit, /keepMounted=\{keepMounted\}/);
  assert.match(
    layer,
    /keepMounted \? \(\s*\/\/[\s\S]*?data-settings-layer-collapsed="advanced"[\s\S]*?className="invisible h-0 overflow-hidden"/,
  );
});

test("ai-models source contract: the page adds no new user-visible strings", () => {
  const source = readPage();
  const locales = ["de", "en", "fr", "pl", "uk", "vi", "zh"];
  const en = readLocaleBundle("en");

  // Every literal the page passes to t() must exist in en (the kit's single
  // new string, the Advanced summary, is added to all seven locales).
  const keys = new Set<string>();
  for (const match of source.matchAll(/\bt\(\s*"([^"]+)"/g)) {
    keys.add(match[1]);
  }
  assert.ok(keys.size > 0, "the page should translate its copy");
  const missing = [...keys].filter((key) => !(key in en));
  assert.deepEqual(missing, [], `untranslated page strings: ${missing.join(", ")}`);

  for (const locale of locales) {
    const catalog = readLocaleBundle(locale);
    assert.ok(
      "Usage today, spend caps, provider profiles and their models" in catalog,
      `${locale} is missing the Advanced summary`,
    );
  }
});

// --- Modes and sub-agents fold-in (item 78, step 2) --------------------------

const modesSectionPath = path.join(
  webRoot,
  "features",
  "settings",
  "sections",
  "agent",
  "modes",
  "AgentModesSection.tsx",
);

function readModesSection() {
  return fs.readFileSync(modesSectionPath, "utf8");
}

test("ai-models source contract: the modes section renders above the provider workspace", () => {
  const source = readPage();

  assert.match(
    source,
    /import \{ AgentModesSection \} from "\.\/agent\/modes\/AgentModesSection"/,
  );
  const modesIndex = source.indexOf("<AgentModesSection");
  const workspaceIndex = source.indexOf("<EnginesWorkspace");
  assert.notEqual(modesIndex, -1, "the modes section should be mounted on the page");
  assert.notEqual(workspaceIndex, -1, "EnginesWorkspace should still be mounted");
  assert.ok(
    modesIndex < workspaceIndex,
    "modes and sub-agents come before the engine/provider library",
  );
  // Both are Essentials: outside the Advanced layer, in server order.
  const advancedIndex = source.indexOf("<Advanced");
  assert.ok(modesIndex < advancedIndex, "the modes section is not behind Advanced");
});

test("ai-models source contract: EnginesWorkspace and the key card are untouched", () => {
  const source = readPage();
  const engines = readFile(
    "features",
    "settings",
    "sections",
    "agent",
    "EnginesWorkspace.tsx",
  );

  // The fold-in adds a section; it does not edit the workspace it renders above.
  assert.match(source, /import EnginesWorkspace from "\.\/agent\/EnginesWorkspace"/);
  assert.match(source, /<EnginesWorkspace/);
  assert.match(source, /providerDetail=\{providerEditor\}/);
  assert.match(source, /onSettingsSaved=\{applyLoadedSettings\}/);
  assert.match(source, /<AgentKeyCard/);
  // The workspace still owns its own list, editor and switches; no modes code
  // was threaded into it.
  assert.doesNotMatch(engines, /AgentModesSection/);
  assert.doesNotMatch(engines, /agent\/modes\//);
});

test("ai-models source contract: the section draws the flag-off copy exactly once", () => {
  const section = readModesSection();

  const title = "Modes and sub-agents are not available on this deployment yet.";
  const body =
    "An administrator has not turned them on. Your provider, model and key below keep working exactly as they do today.";
  assert.equal(section.split(title).length - 1, 1, "flag-off title appears once");
  assert.equal(section.split(body).length - 1, 1, "flag-off body appears once");
  // It is one Callout with one retry, and it is not a fake control surface.
  assert.match(section, /data-testid="agent-modes-flag-off"/);
  assert.match(section, /<Callout/);
  assert.match(section, /t\("Check again"\)/);
});

test("ai-models source contract: no bindings editor and none of the cut agent controls", () => {
  const page = readPage();
  const section = readModesSection();
  const agents = readFile(
    "features",
    "settings",
    "sections",
    "agent",
    "agents",
    "AgentsList.tsx",
  );
  const cards = readFile(
    "features",
    "settings",
    "sections",
    "agent",
    "modes",
    "ModeCards.tsx",
  );
  const surface = [page, section, agents, cards].join("\n");
  const client = readFile("lib", "agent-modes.ts");

  // OUT OF SCOPE this PR: no /agent/bindings editor, no create/edit/delete of
  // an agent, no export control, no live "test model" button.
  assert.doesNotMatch(surface, /\/agent\/bindings/);
  assert.doesNotMatch(surface, /\.createAgent\(|\.deleteAgent\(|delete_agent|create_agent/);
  assert.doesNotMatch(surface, /Create agent|Delete agent|Edit agent/);
  assert.doesNotMatch(surface, /Export agent|Download agent/);
  assert.doesNotMatch(surface, /\/test["'`]/);
  assert.doesNotMatch(surface, /Test model|Test connection/);
  assert.doesNotMatch(agents, /download=/);
  // No export route anywhere: the read-only view renders the list's own
  // source_text, so the client carries neither the path nor a method for it.
  assert.doesNotMatch(surface, /\/agent\/agents\/\$\{[^}]*\}\/export/);
  assert.doesNotMatch(agents, /exportAgent/);
  assert.doesNotMatch(client, /\/export/);
  assert.doesNotMatch(client, /exportAgent/);
});

test("ai-models source contract: every mode string is translated in all seven locales", () => {
  // The section's copy is the page's copy: the used-key audit would catch a
  // missing key, this pins the section itself so a new literal cannot slip in
  // untranslated while the audit's floor still passes.
  const locales = ["de", "en", "fr", "pl", "uk", "vi", "zh"];
  const sources = [
    readModesSection(),
    readFile("features", "settings", "sections", "agent", "modes", "ModeCards.tsx"),
    readFile("features", "settings", "sections", "agent", "modes", "DefaultBindingCard.tsx"),
    readFile("features", "settings", "sections", "agent", "modes", "ModeModelPicker.tsx"),
    readFile("features", "settings", "sections", "agent", "modes", "reasons.ts"),
    readFile("features", "settings", "sections", "agent", "agents", "AgentsList.tsx"),
  ].join("\n");
  const keys = new Set<string>();
  for (const match of sources.matchAll(/\bt\(\s*"([^"]+)"/g)) keys.add(match[1]);
  // The mode headings are keys too: the card translates the server's label.
  assert.match(sources, /t\(card\.label, \{ defaultValue: card\.label \}\)/);
  for (const heading of ["Chat", "Build", "Teach"]) keys.add(heading);
  assert.ok(keys.size > 0);

  for (const locale of locales) {
    const catalog = readLocaleBundle(locale);
    const missing = [...keys].filter((key) => !(key in catalog));
    assert.deepEqual(missing, [], `${locale} is missing: ${missing.join(", ")}`);
  }
});
