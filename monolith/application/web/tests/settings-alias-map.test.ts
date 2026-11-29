import test from "node:test";
import assert from "node:assert/strict";

import {
  SETTINGS_ALIASES,
  resolveSettingsKey,
  settingsAnchorHref,
} from "../features/settings/navigation/settings-nav";
import {
  legacySettingsDestination,
  visibleSettingsPages,
} from "../features/settings/navigation/settings-pages";

/** The four pages the settings hub serves. */
const FOUR = new Set(["general", "appearance", "memory", "agent"]);

/**
 * Every route the hub has served, with its old names. `/settings/progress` is
 * deliberately absent: it was not a settings page and goes to /learn/progress.
 */
const RETIRED = [
  "connections",
  "llm",
  "task-models",
  "embedding",
  "search",
  "voice",
  "multimodal",
  "tts",
  "stt",
  "image",
  "video",
  "imagegen",
  "videogen",
  "tools",
  "capabilities",
  "starters",
  "attachments",
  "video-learning",
  "usage",
  "knowledge",
  "document-parsing",
  "network",
  "status",
  "about",
  "data-migration",
  "agent-claude-code",
  "agent-codex",
  "agent-grok",
  "agent-antigravity",
  "agent-kimi",
  "agent-opencode",
  "agent-mimo",
  "agent-hermes",
  "agent-hermes-remote",
  "agent-openclaw",
  // Older synonyms.
  "models",
  "chat",
  "agents",
  "overview",
];

const access = (hideLegacyOnly: boolean) => ({
  resolved: true,
  hideAdminOnly: true,
  hideLegacyOnly,
  showLearnerOnly: false,
  showGuardianOnly: false,
});

test("the alias map and the retired list cover each other", () => {
  // A new alias that nobody exercises here would go untested; a listed key
  // that lost its alias would fall through to a page that no longer exists.
  assert.deepEqual(Object.keys(SETTINGS_ALIASES).sort(), [...RETIRED].sort());
});

test("every retired settings route lands on one of the four pages", () => {
  for (const key of RETIRED) {
    const page = resolveSettingsKey(key);
    assert.ok(FOUR.has(page), `${key} resolved to ${page}`);
    assert.equal(settingsAnchorHref(key), `/settings/${page}`, key);
    assert.equal(legacySettingsDestination(`#${key}`, ""), `/settings/${page}`, key);
  }
});

test("the same four pages are the whole navigation, with or without the legacy service", () => {
  for (const hideLegacyOnly of [true, false]) {
    const keys = visibleSettingsPages(access(hideLegacyOnly)).map(page => page.key);
    assert.deepEqual(
      [...keys].sort(),
      [...FOUR].sort(),
      `hideLegacyOnly=${hideLegacyOnly} produced ${keys.join(",")}`,
    );
  }
});

test("progress leaves settings for the real learner progress page", () => {
  assert.equal(legacySettingsDestination("#progress", ""), "/learn/progress");
  assert.equal(legacySettingsDestination("#progress?from=old", ""), "/learn/progress");
  assert.ok(
    !visibleSettingsPages(access(false)).some(page => page.key === "progress"),
  );
});
