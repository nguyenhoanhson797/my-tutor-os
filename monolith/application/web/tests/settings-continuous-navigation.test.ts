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
  SETTINGS_PAGE_GROUPS,
} from "../features/settings/navigation/settings-pages";

const admin = {
  resolved: true,
  hideAdminOnly: false,
  showLearnerOnly: false,
  showGuardianOnly: false,
};

test("legacy settings bookmarks resolve to a real page, preserving profile links", () => {
  assert.equal(legacySettingsDestination("", ""), "/settings/general");
  assert.equal(legacySettingsDestination("#overview", ""), "/settings/general");
  assert.equal(
    legacySettingsDestination("#document-parsing", ""),
    "/settings/memory",
  );
  assert.equal(
    legacySettingsDestination("#llm?profile=old%20id", ""),
    "/settings/llm?profile=old+id",
  );
  assert.equal(
    legacySettingsDestination("#llm", "?profile=old-id"),
    "/settings/llm?profile=old-id",
  );
  assert.equal(
    legacySettingsDestination("#agent", ""),
    "/settings/ai-models",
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

test("every page the rail lists is a page served under its own name", () => {
  const rail = SETTINGS_PAGE_GROUPS.flatMap(group => group.keys).sort();
  // A nav key that resolved elsewhere would send the rail to a different page.
  for (const group of SETTINGS_PAGE_GROUPS) {
    for (const key of group.keys) {
      assert.equal(settingsAnchorHref(key), `/settings/${key}`);
    }
  }
  const pages = new Set(
    visibleSettingsPages({
      ...admin,
      hideLegacyOnly: true,
      showLearnerOnly: false,
      showGuardianOnly: false,
    }).map(page => page.key),
  );
  assert.deepEqual([...pages].sort(), rail);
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
  // The AI & Models page persists in the platform database, not a settings file.
  assert.equal(storagePathFor("/settings/ai-models"), null);
  assert.equal(storagePathFor("/settings/agent"), null);
  assert.equal(
    storagePathFor("/settings", "memory"),
    "data/user/settings/main.yaml",
  );
  // The model editors returned as real pages: they own the catalog file again.
  assert.equal(
    storagePathFor("/settings/llm"),
    "data/user/settings/model_catalog.json",
  );
  assert.equal(storagePathFor("/settings/about"), "data/user/settings/interface.json");
});


test("voice and generation links are their own pages again, and old names reach them", () => {
  const keys = visibleSettingsPages(admin).map(page => page.key);
  assert.ok(keys.includes("voice"));
  assert.ok(keys.includes("multimodal"));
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
    assert.equal(
      settingsAnchorHref(key),
      key === "image" || key === "video"
        ? "/settings/multimodal"
        : `/settings/${key}`,
    );
  }
  assert.equal(
    legacySettingsDestination("#tts", "?profile=saved"),
    "/settings/tts?profile=saved",
  );
});
