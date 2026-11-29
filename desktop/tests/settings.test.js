const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const settings = require("../src/settings");

function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mytutoros-settings-"));
  try {
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function withEnv(name, value, run) {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
}

test("an environment feed override is saved so it survives an update restart", () => {
  withTempDir(dir =>
    withEnv("MYTUTOROS_UPDATE_FEED_URL", "http://127.0.0.1:47090", () => {
      const first = settings.loadSettings(dir);
      assert.equal(first.updateFeedUrl, "http://127.0.0.1:47090");
      assert.equal(JSON.parse(fs.readFileSync(settings.settingsFile(dir), "utf8")).updateFeedUrl, "http://127.0.0.1:47090");
    }),
  );

  withTempDir(dir => {
    withEnv("MYTUTOROS_UPDATE_FEED_URL", "http://127.0.0.1:47090", () => settings.loadSettings(dir));
    withEnv("MYTUTOROS_UPDATE_FEED_URL", undefined, () => {
      assert.equal(settings.loadSettings(dir).updateFeedUrl, "http://127.0.0.1:47090");
    });
  });
});

test("a saved feed still wins when no environment override is present", () => {
  withTempDir(dir => {
    fs.writeFileSync(
      settings.settingsFile(dir),
      `${JSON.stringify({ home: path.join(dir, "home"), updateFeedUrl: "https://example.test/feed" })}\n`,
      "utf8",
    );
    withEnv("MYTUTOROS_UPDATE_FEED_URL", undefined, () => {
      assert.equal(settings.loadSettings(dir).updateFeedUrl, "https://example.test/feed");
    });
  });
});

test("the warm stack setting defaults on, persists off, and is written by saveSettings", () => {
  withTempDir(dir => {
    assert.equal(settings.loadSettings(dir).keepStackWarm, true);
    settings.saveSettings(dir, { home: path.join(dir, "home"), updateFeedUrl: "", keepStackWarm: false });
    assert.equal(settings.loadSettings(dir).keepStackWarm, false);
    const saved = JSON.parse(fs.readFileSync(settings.settingsFile(dir), "utf8"));
    assert.equal(saved.keepStackWarm, false);
  });
});
