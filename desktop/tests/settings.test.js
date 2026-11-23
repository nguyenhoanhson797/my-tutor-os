const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const settings = require("../src/settings");

test("missing settings fall back to a home under the user data directory", () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-settings-"));
  try {
    const loaded = settings.loadSettings(userData);
    assert.equal(loaded.home, path.join(userData, "home"));
    assert.equal(loaded.runtime, "device");
    assert.equal(loaded.updateUrl, "");
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test("the runtime choice survives a reload", () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-settings-"));
  try {
    settings.saveSettings(userData, { home: path.join(userData, "home"), runtime: "compose", updateUrl: "" });
    assert.equal(settings.loadSettings(userData).runtime, "compose");
    settings.saveSettings(userData, { home: path.join(userData, "home"), runtime: "unknown", updateUrl: "" });
    assert.equal(settings.loadSettings(userData).runtime, "device");
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test("saved settings survive a reload", () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-settings-"));
  try {
    const home = path.join(userData, "elsewhere");
    settings.saveSettings(userData, { home, updateUrl: "https://updates.example.test/latest.json" });
    const loaded = settings.loadSettings(userData);
    assert.equal(loaded.home, home);
    assert.equal(loaded.updateUrl, "https://updates.example.test/latest.json");
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
