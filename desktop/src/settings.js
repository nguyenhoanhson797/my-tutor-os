/** Per-user desktop settings: where the home lives and where updates come from. */

const fs = require("node:fs");
const path = require("node:path");

function settingsFile(userData) {
  return path.join(userData, "settings.json");
}

function defaults(userData) {
  return {
    home: String(process.env.MYTUTOROS_HOME || "").trim() || path.join(userData, "home"),
    updateFeedUrl: String(process.env.MYTUTOROS_UPDATE_FEED_URL || "").trim(),
  };
}

function loadSettings(userData) {
  const fallback = defaults(userData);
  const file = settingsFile(userData);
  const saved = fs.existsSync(file);
  let settings;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    settings = {
      home: typeof parsed.home === "string" && parsed.home.trim() ? parsed.home : fallback.home,
      updateFeedUrl: typeof parsed.updateFeedUrl === "string" ? parsed.updateFeedUrl : fallback.updateFeedUrl,
    };
  } catch {
    settings = fallback;
  }
  // electron-updater relaunches the app after an update without the environment it was started
  // with. Persist an explicit feed override so the next start still points at the same feed.
  const envFeed = String(process.env.MYTUTOROS_UPDATE_FEED_URL || "").trim();
  if (envFeed && (!saved || envFeed !== settings.updateFeedUrl)) {
    settings.updateFeedUrl = envFeed;
    saveSettings(userData, settings);
  }
  return settings;
}

function saveSettings(userData, settings) {
  fs.mkdirSync(userData, { recursive: true });
  const value = {
    home: String(settings.home || "").trim() || defaults(userData).home,
    updateFeedUrl: String(settings.updateFeedUrl || "").trim(),
  };
  const target = settingsFile(userData);
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8" });
  fs.renameSync(temporary, target);
  return value;
}

module.exports = { defaults, loadSettings, saveSettings, settingsFile };
