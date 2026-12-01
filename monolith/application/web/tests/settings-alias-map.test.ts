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
 * Me & Privacy and Agent becomes AI & Models. They are real pages today, not
 * aliases, so every retired key may point at them until those PRs land.
 */
const INTERIM_PAGES = new Set(["general", "memory", "agent"]);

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
  const built = new Set(["general"]);
  for (const [key, target] of Object.entries(SETTINGS_PLAN_TARGETS)) {
    if (key === target || !built.has(target)) continue;
    assert.equal(
      resolveSettingsKey(key),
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
      PLAN_PAGES.has(key) || INTERIM_PAGES.has(key) || CONDITIONAL_PAGES.has(key),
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

test("the same pages are the whole navigation, with or without the legacy service", () => {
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
      [...SETTINGS_PAGE_GROUPS.flatMap(group => group.keys)].sort(),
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

test("progress leaves settings for the real learner progress page", () => {
  assert.equal(legacySettingsDestination("#progress", ""), "/learn/progress");
  assert.equal(legacySettingsDestination("#progress?from=old", ""), "/learn/progress");
  assert.ok(
    !visibleSettingsPages(access(false)).some(page => page.key === "progress"),
  );
});
