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

test("MYTUTOROS_HOME wins over a saved home, without being persisted over it (item 232)", () =>
  withTempDir(dir => {
    const ownerHome = path.join(dir, "owner-home");
    const isolatedHome = path.join(dir, "isolated-home");
    fs.writeFileSync(
      settings.settingsFile(dir),
      `${JSON.stringify({ home: ownerHome, updateFeedUrl: "", keepStackWarm: true })}\n`,
      "utf8",
    );
    withEnv("MYTUTOROS_HOME", isolatedHome, () => {
      assert.equal(settings.loadSettings(dir).home, isolatedHome);
      // A save during the isolated launch (feed persist, a toggle) must not rewrite the
      // recorded home: the next ordinary launch would otherwise land on the isolated home.
      settings.saveSettings(dir, { home: isolatedHome, updateFeedUrl: "https://example.test/feed", keepStackWarm: true });
      const saved = JSON.parse(fs.readFileSync(settings.settingsFile(dir), "utf8"));
      assert.equal(saved.home, ownerHome);
      assert.equal(saved.updateFeedUrl, "https://example.test/feed");
    });
    withEnv("MYTUTOROS_HOME", undefined, () => {
      assert.equal(settings.loadSettings(dir).home, ownerHome);
    });
  }));

test("MYTUTOROS_HOME is recorded when no settings file exists yet (item 232)", () =>
  withTempDir(dir => {
    const isolatedHome = path.join(dir, "isolated-home");
    withEnv("MYTUTOROS_HOME", isolatedHome, () => {
      settings.saveSettings(dir, { home: isolatedHome, updateFeedUrl: "", keepStackWarm: true });
      const saved = JSON.parse(fs.readFileSync(settings.settingsFile(dir), "utf8"));
      assert.equal(saved.home, isolatedHome);
    });
  }));

test("the warm stack setting defaults on, persists off, and is written by saveSettings", () => {
  withTempDir(dir => {
    assert.equal(settings.loadSettings(dir).keepStackWarm, true);
    settings.saveSettings(dir, { home: path.join(dir, "home"), updateFeedUrl: "", keepStackWarm: false });
    assert.equal(settings.loadSettings(dir).keepStackWarm, false);
    const saved = JSON.parse(fs.readFileSync(settings.settingsFile(dir), "utf8"));
    assert.equal(saved.keepStackWarm, false);
  });
});
