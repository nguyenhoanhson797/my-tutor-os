import test from "node:test";
import assert from "node:assert/strict";
import {
  settingsAnchorHref,
  storagePathFor,
  SETTINGS_CATEGORIES,
} from "../features/settings/navigation/settings-nav";
import {
  legacySettingsDestination,
  visibleSettingsPages,
  settingsPageFamily,
  SETTINGS_PAGE_GROUPS,
} from "../features/settings/navigation/settings-pages";

const admin = {
  resolved: true,
  hideAdminOnly: false,
  showLearnerOnly: false,
  showGuardianOnly: false,
};

test("legacy settings bookmarks resolve to one of the four pages, preserving profile links", () => {
  assert.equal(legacySettingsDestination("", ""), "/settings/general");
  assert.equal(legacySettingsDestination("#overview", ""), "/settings/general");
  assert.equal(
    legacySettingsDestination("#document-parsing", ""),
    "/settings/memory",
  );
  assert.equal(
    legacySettingsDestination("#llm?profile=old%20id", ""),
    "/settings/agent?profile=old+id",
  );
  assert.equal(
    legacySettingsDestination("#llm", "?profile=old-id"),
    "/settings/agent?profile=old-id",
  );
  assert.equal(legacySettingsDestination("#%invalid", ""), "/settings/general");
  // Progress was a settings entry that rendered nothing; the real screen is not in settings.
  assert.equal(legacySettingsDestination("#progress", ""), "/learn/progress");
  for (const category of SETTINGS_CATEGORIES) {
    for (const leaf of category.children ?? [category]) {
      assert.equal(
        legacySettingsDestination(`#${leaf.key}`, ""),
        settingsAnchorHref(leaf.key),
      );
    }
  }
});

test("the navigation is exactly the four pages, each a visible page", () => {
  assert.deepEqual(
    SETTINGS_PAGE_GROUPS.flatMap(group => group.keys).sort(),
    ["agent", "appearance", "general", "memory"],
  );
  // A nav key that resolved elsewhere would send the rail to a different page.
  for (const group of SETTINGS_PAGE_GROUPS) {
    for (const key of group.keys.flatMap(settingsPageFamily)) {
      assert.equal(settingsAnchorHref(key), `/settings/${key}`);
    }
  }
  const pages = new Set(
    visibleSettingsPages({
      ...admin,
      showLearnerOnly: true,
      showGuardianOnly: true,
    }).map(page => page.key),
  );
  for (const key of SETTINGS_PAGE_GROUPS.flatMap(group =>
    group.keys.flatMap(settingsPageFamily),
  )) {
    assert.ok(pages.has(key), key);
  }
});

test("restricted pages stay hidden, including when searched or linked directly", () => {
  const keys = visibleSettingsPages({
    ...admin,
    hideAdminOnly: true,
    showLearnerOnly: true,
  }).map(page => page.key);
  assert.ok(keys.includes("learner-profile"));
  assert.ok(!keys.includes("guardian"));
  assert.ok(!keys.includes("attachments"));
  assert.ok(!keys.includes("agent-codex"));
});

test("the kept pages expose their configuration storage destinations", () => {
  assert.equal(storagePathFor("/settings/general"), "data/user/settings/interface.json");
  assert.equal(storagePathFor("/settings/appearance"), "data/user/settings/interface.json");
  assert.equal(storagePathFor("/settings/memory"), "data/user/settings/main.yaml");
  assert.equal(storagePathFor("/settings/agent"), null);
  assert.equal(
    storagePathFor("/settings", "memory"),
    "data/user/settings/main.yaml",
  );
  // Retired routes redirect into the four, so they inherit the target page's answer.
  assert.equal(storagePathFor("/settings/llm"), null);
  assert.equal(storagePathFor("/settings/about"), "data/user/settings/interface.json");
});


test("voice and generation links resolve to the AI agent page", () => {
  const keys = visibleSettingsPages(admin).map(page => page.key);
  assert.ok(!keys.includes("voice"));
  assert.ok(!keys.includes("multimodal"));
  for (const key of [
    "tts",
    "stt",
    "voice",
    "image",
    "video",
    "imagegen",
    "videogen",
    "multimodal",
  ]) {
    assert.equal(settingsAnchorHref(key), "/settings/agent");
  }
  assert.equal(
    legacySettingsDestination("#tts", "?profile=saved"),
    "/settings/agent?profile=saved",
  );
});
