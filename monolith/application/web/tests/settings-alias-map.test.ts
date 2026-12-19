import test from "node:test";
import assert from "node:assert/strict";

import {
  SETTINGS_ALIASES,
  SETTINGS_CATEGORIES,
  SETTINGS_PLAN_PAGES,
  SETTINGS_PLAN_TARGETS,
  resolveSettingsKey,
  settingsAnchorHref,
} from "../features/settings/navigation/settings-nav";
import {
  SETTINGS_PAGE_GROUPS,
  SETTINGS_PROGRESS_HREF,
  legacySettingsDestination,
  visibleSettingsPages,
} from "../features/settings/navigation/settings-pages";

/**
 * Pages the plan serves (or has approved). The plan lands one page at a time;
 * this set is the destination contract, and a page PR that introduces any
 * other slug fails here.
 */
const PLAN_PAGES = new Set([
  "general",
  "ai-models",
  "agents",
  "skills-tools",
  "me-privacy",
  "usage-status",
  "usage-limits",
]);

/**
 * Pages that still carry content the six-page plan will absorb: Memory becomes
 * Me & Privacy. The AI agent page became AI & Models under its plan name, so
 * `agent` is an alias now, not a page.
 */
const INTERIM_PAGES = new Set(["general", "memory"]);

/**
 * The model editors D2 restored as pages of their own: the plan folds them
 * into AI & Models, and they stay real pages (wherever the legacy settings
 * service resolves) until that fold-in happens. They resolve to themselves,
 * which is why they are not aliases.
 */
const MODEL_EDITOR_PAGES = [
  "connections",
  "llm",
  "task-models",
  "embedding",
  "search",
  "voice",
  "multimodal",
  "tts",
  "stt",
  "imagegen",
  "videogen",
];

/**
 * Conditional leaves the plan keeps behind an access check rather than the rail:
 * a learner profile and a guardian view belong to Me & Privacy, but only the
 * matching account type can open them.
 */
const CONDITIONAL_PAGES = new Set(["learner-profile", "guardian"]);

/** Reasons that are not the plan's own pages but must keep resolving. */
const OLD_SYNONYMS = [
  "models",
  "chat",
  "overview",
  "image",
  "video",
  "tts",
  "stt",
  "imagegen",
  "videogen",
  "starters",
  "knowledge",
  "document-parsing",
  "data-migration",
  "status",
  "about",
  "network",
  "usage",
];

const access = (hideLegacyOnly: boolean) => ({
  resolved: true,
  hideAdminOnly: true,
  hideLegacyOnly,
  showLearnerOnly: true,
  showGuardianOnly: true,
});

/** Every key the settings registry or the plan knows about. */
function registryKeys(): string[] {
  return [
    ...SETTINGS_CATEGORIES.flatMap(category =>
      category.children ? category.children.map(leaf => leaf.key) : [category.key]
    ),
    ...SETTINGS_PAGE_GROUPS.flatMap(group => group.keys),
    ...MODEL_EDITOR_PAGES,
    ...OLD_SYNONYMS,
  ];
}

test("the plan's destinations are exactly the six pages", () => {
  const targets = new Set(Object.values(SETTINGS_PLAN_TARGETS));
  // A seventh destination, or a page the plan drops, fails this equality.
  assert.deepEqual([...targets].sort(), [...SETTINGS_PLAN_PAGES].sort());
});

test("every key the registry serves has a plan page", () => {
  for (const key of registryKeys()) {
    assert.ok(
      key in SETTINGS_PLAN_TARGETS,
      `${key} has no destination in the six-page plan`,
    );
  }
});

test("a built plan page is where the runtime map already sends its keys", () => {
  const built = new Set(["general", "ai-models"]);
  for (const [key, target] of Object.entries(SETTINGS_PLAN_TARGETS)) {
    if (key === target || !built.has(target)) continue;
    const resolved = resolveSettingsKey(key);
    // The runtime map sends the key to a real page, and that page's plan
    // destination is the target: an old synonym may land on one of the model
    // editors (`models` -> llm), which the plan folds into AI & Models.
    assert.equal(
      SETTINGS_PLAN_TARGETS[resolved],
      target,
      `${key} should already reach the built page ${target}`,
    );
  }
});

test("the alias map is one step and every key lands on a real page", () => {
  const pages = new Set(visibleSettingsPages(access(false)).map(page => page.key));
  for (const [key, target] of Object.entries(SETTINGS_ALIASES)) {
    assert.equal(resolveSettingsKey(key), target, `${key} does not resolve directly`);
    assert.ok(
      !(target in SETTINGS_ALIASES),
      `${key} chains through another alias (${target})`,
    );
    assert.ok(pages.has(target), `${key} resolves to ${target}, which is not a page`);
    assert.equal(settingsAnchorHref(key), `/settings/${target}`, key);
    assert.equal(legacySettingsDestination(`#${key}`, ""), `/settings/${target}`, key);
  }
});

test("nothing the registry once served is left without a destination", () => {
  const pages = new Set(visibleSettingsPages(access(false)).map(page => page.key));
  for (const key of registryKeys()) {
    if (key === "progress") {
      assert.equal(legacySettingsDestination("#progress", ""), SETTINGS_PROGRESS_HREF);
      continue;
    }
    assert.ok(
      pages.has(key) || key in SETTINGS_ALIASES,
      `${key} is neither a page nor an alias; a link to it would be lost`,
    );
  }
});

test("every real page is one the six-page plan will keep", () => {
  const pages = visibleSettingsPages(access(false)).map(page => page.key);
  for (const key of pages) {
    assert.ok(
      PLAN_PAGES.has(key) ||
        INTERIM_PAGES.has(key) ||
        CONDITIONAL_PAGES.has(key) ||
        MODEL_EDITOR_PAGES.includes(key),
      `${key} is a page outside the plan and outside the interim set`,
    );
  }
});

test("the rail is exactly the pages that resolve to themselves", () => {
  const rail = SETTINGS_PAGE_GROUPS.flatMap(group => group.keys);
  for (const key of rail) {
    assert.equal(resolveSettingsKey(key), key, `${key} is listed but resolves elsewhere`);
    assert.equal(settingsAnchorHref(key), `/settings/${key}`, key);
  }
  const pages = visibleSettingsPages({
    resolved: true,
    hideAdminOnly: false,
    hideLegacyOnly: true,
    showLearnerOnly: false,
    showGuardianOnly: false,
  })
    .map(page => page.key)
    .sort();
  assert.deepEqual(pages, [...rail].sort());
});

test("the rail is the whole navigation without the legacy service; the model editors return with it", () => {
  const rail = SETTINGS_PAGE_GROUPS.flatMap(group => group.keys).sort();
  for (const hideLegacyOnly of [true, false]) {
    const keys = visibleSettingsPages({
      ...access(hideLegacyOnly),
      showLearnerOnly: false,
      showGuardianOnly: false,
    })
      .map(page => page.key)
      .sort();
    assert.deepEqual(
      keys,
      hideLegacyOnly ? rail : [...rail, ...MODEL_EDITOR_PAGES].sort(),
      `hideLegacyOnly=${hideLegacyOnly} produced ${keys.join(",")}`,
    );
  }
});

test("appearance and starters are absorbed by General; their old links still land", () => {
  assert.equal(resolveSettingsKey("appearance"), "general");
  assert.equal(resolveSettingsKey("starters"), "general");
  assert.equal(legacySettingsDestination("#appearance", ""), "/settings/general");
  assert.equal(legacySettingsDestination("#starters", ""), "/settings/general");
  assert.ok(
    !visibleSettingsPages(access(false)).some(page => page.key === "appearance"),
  );
  assert.ok(
    !visibleSettingsPages(access(false)).some(page => page.key === "starters"),
  );
});

test("every retired General key still lands on General (item 78 kit slice)", () => {
  // The General page absorbed appearance, starters, network/proxy and the
  // deployment/about keys. Every retired key must keep resolving to the
  // built General page in one step — old links, anchors and legacy hashes.
  const generalAliases = [
    "appearance",
    "starters",
    "network",
    "status",
    "about",
    "data-migration",
    "overview",
  ];
  for (const key of generalAliases) {
    assert.equal(SETTINGS_ALIASES[key], "general", `${key} alias`);
    assert.equal(resolveSettingsKey(key), "general", key);
    assert.equal(settingsAnchorHref(key), "/settings/general", key);
    assert.equal(legacySettingsDestination(`#${key}`, ""), "/settings/general", key);
  }
  assert.equal(resolveSettingsKey("general"), "general");
});

test("every AI & Models key lands on ai-models (item 78 kit slice)", () => {
  // AI & Models is built. The AI agent page became it under its plan name, so
  // `agent` is an alias; every other key below already resolves to a model
  // editor the plan folds into this page, and that editor's plan destination is
  // ai-models. Assert the one-step map, the anchor href and the legacy hash.
  const aiModelsKeys = [
    "agent",
    "connections",
    "llm",
    "task-models",
    "embedding",
    "search",
    "voice",
    "multimodal",
    "models",
    "tts",
    "stt",
    "imagegen",
    "videogen",
    "image",
    "video",
  ];
  for (const key of aiModelsKeys) {
    const resolved = resolveSettingsKey(key);
    assert.equal(
      SETTINGS_PLAN_TARGETS[resolved],
      "ai-models",
      `${key} resolves to ${resolved}, which the plan does not serve as AI & Models`,
    );
    assert.equal(settingsAnchorHref(key), `/settings/${resolved}`, key);
    assert.equal(
      legacySettingsDestination(`#${key}`, ""),
      `/settings/${resolved}`,
      key,
    );
  }
  // The page itself is a page, not an alias, and it is one step from `agent`.
  assert.equal(resolveSettingsKey("ai-models"), "ai-models");
  assert.equal(SETTINGS_ALIASES.agent, "ai-models");
  assert.equal(resolveSettingsKey("agent"), "ai-models");
  assert.equal(settingsAnchorHref("agent"), "/settings/ai-models");
  assert.equal(legacySettingsDestination("#agent", ""), "/settings/ai-models");
  // The two old synonyms that reach the multimodal editor keep their name.
  assert.equal(SETTINGS_ALIASES.models, "llm");
  assert.equal(SETTINGS_ALIASES.image, "multimodal");
  assert.equal(SETTINGS_ALIASES.video, "multimodal");
});

test("progress leaves settings for the real learner progress page", () => {
  assert.equal(legacySettingsDestination("#progress", ""), "/learn/progress");
  assert.equal(legacySettingsDestination("#progress?from=old", ""), "/learn/progress");
  assert.ok(
    !visibleSettingsPages(access(false)).some(page => page.key === "progress"),
  );
});
